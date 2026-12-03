import { expect, it } from 'vitest';
import { audioImportAccept, audioImportFormat } from '../packages/audio/src/import-formats';
import { decodeSoundDesignerII, pairSoundDesignerForks, pairSelectedSoundDesignerForks } from '../packages/audio/src/sound-designer';
import { appleDoubleSoundDesignerFixture, macBinarySoundDesignerFixture, refreshMacBinaryFixtureChecksum, soundDesignerFixture, splitSoundDesignerFixture } from './sound-designer-fixture';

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

it('reads legacy Sound Designer II recordings with the sample width and rate reversed', () => {
  const samples = [[-8388608, -128, 8388607], [4194304, 128, -256]];
  const source = soundDesignerFixture(samples, 24, 48000, 2, 'swapped');
  const original = source.slice();
  expect(decodeSoundDesignerII(source)).toEqual(decodeSoundDesignerII(soundDesignerFixture(samples, 24, 48000)));
  expect(source).toEqual(original);
  expect(() => decodeSoundDesignerII(soundDesignerFixture([[0]], 24, 7999, 2, 'swapped'))).toThrow(/8000/);
  expect(() => decodeSoundDesignerII(soundDesignerFixture([[0], [0], [0]], 24, 48000, 2, 'swapped'))).toThrow(/mono or stereo/);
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

it('imports AppleSingle v1 with the Macintosh home file system field and bounded forks', () => {
  const samples = [[-32768, 3, 0, 32767], [32767, 0, -1, -32768]];
  const source = soundDesignerFixture(samples, 16, 32000, 1), original = source.slice();
  const result = decodeSoundDesignerII(source);
  expect(result).toMatchObject({ sampleRate: 32000, frames: 4 });
  expect(result.channels.map(channel => Array.from(channel, sample => sample * 32768))).toEqual(samples);
  expect(source).toEqual(original);
  expect(() => decodeSoundDesignerII(source, { maxPcmBytes: 31 })).toThrow(/budget/);
  expect(() => decodeSoundDesignerII(source.subarray(0, -1))).toThrow(/entry bounds/);
  const unknownVersion = source.slice();
  new DataView(unknownVersion.buffer).setUint32(4, 0x00030000);
  expect(() => decodeSoundDesignerII(unknownVersion)).toThrow(/AppleSingle/);
});

it.each([1, 2] as const)('pairs Sound Designer II audio with an AppleDouble v%i sidecar', async version => {
  const source = soundDesignerFixture([[-8388608, 256, 768], [4194304, 512, -256]], 24, 44100, version);
  const { data, companion } = appleDoubleSoundDesignerFixture(source);
  const raw = new File([data], 'Transfer.sd2');
  const sidecar = (bytes: Uint8Array) => new File([Uint8Array.from(bytes)], '._Transfer.sd2');
  const paired = await pairSoundDesignerForks(raw, sidecar(companion));
  expect(paired.name).toBe(raw.name);
  expect(decodeSoundDesignerII(new Uint8Array(await paired.arrayBuffer()))).toEqual(decodeSoundDesignerII(source));
  await expect(pairSoundDesignerForks(raw, sidecar(companion.subarray(0, -1)))).rejects.toThrow(/entry bounds/);
  await expect(pairSoundDesignerForks(raw, sidecar(source))).rejects.toThrow(/AppleDouble/);
  const duplicate = companion.slice();
  new DataView(duplicate.buffer).setUint32(26, 2);
  await expect(pairSoundDesignerForks(raw, sidecar(duplicate))).rejects.toThrow(/entry bounds/);
  const controller = new AbortController();
  controller.abort();
  await expect(pairSoundDesignerForks(raw, sidecar(companion), controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
});

it('pairs Sound Designer II audio with a raw resource fork and validates the map during decoding', async () => {
  const source = soundDesignerFixture([[-8388608, 256, 768], [4194304, 512, -256]], 24, 44100);
  const { data, resource } = splitSoundDesignerFixture(source);
  const raw = new File([data], 'Transfer.sd2');
  const decode = async (bytes: Uint8Array) => {
    const paired = await pairSoundDesignerForks(raw, new File([Uint8Array.from(bytes)], 'Transfer.rsrc'));
    expect(paired.name).toBe(raw.name);
    return decodeSoundDesignerII(new Uint8Array(await paired.arrayBuffer()));
  };
  await expect(decode(resource)).resolves.toEqual(decodeSoundDesignerII(source));
  await expect(decode(resource.subarray(0, -1))).rejects.toThrow(/resource map/);
  await expect(decode(resource.subarray(0, 15))).rejects.toThrow(/resource fork companion/);
  const invalid = resource.slice();
  new DataView(invalid.buffer).setUint32(4, invalid.length + 16);
  await expect(decode(invalid)).rejects.toThrow(/resource map/);
});

it.each([0, 129, 130] as const)('imports Sound Designer II from MacBinary version %i', version => {
  const appleSingle = soundDesignerFixture([[-8388608, 256, 768], [4194304, 512, -256]], 24, 44100);
  const source = macBinarySoundDesignerFixture(appleSingle, version, version === 130);
  const owned = new Uint8Array(source.length + 3);
  owned.set(source, 3);
  expect(decodeSoundDesignerII(owned.subarray(3))).toEqual(decodeSoundDesignerII(appleSingle));
  expect(owned.subarray(3)).toEqual(source);
  expect(() => decodeSoundDesignerII(source, { maxPcmBytes: 23 })).toThrow(/budget/);
});

it('rejects invalid MacBinary headers, fork bounds, and missing forks', () => {
  expect(audioImportFormat('Transfer.SD2.BIN')).toBe('sd2');
  expect(audioImportFormat('generic.bin')).toBeUndefined();
  expect(audioImportAccept.split(',')).toContain('.sd2.bin');
  const source = macBinarySoundDesignerFixture(soundDesignerFixture([[1, 2]], 16), 130, true);
  const badChecksum = source.slice();
  badChecksum[3] ^= 1;
  expect(() => decodeSoundDesignerII(badChecksum)).toThrow(/checksum/);
  for (const [at, size, value, error] of [
    [123, 1, 131, /MacBinary header/], [65, 4, 0x54455854, /does not contain/],
    [122, 1, 0, /MacBinary header/],
    [83, 4, 3, /frame-aligned/], [83, 4, 0xffffffff, /bounds/],
    [87, 4, 0, /both the audio data fork/], [99, 2, 0xffff, /bounds/],
  ] as const) {
    const broken = source.slice(), header = new DataView(broken.buffer);
    if (size === 1) header.setUint8(at, value);
    else if (size === 2) header.setUint16(at, value);
    else header.setUint32(at, value);
    refreshMacBinaryFixtureChecksum(broken);
    expect(() => decodeSoundDesignerII(broken)).toThrow(error);
  }
});

it('pairs selected Sound Designer II data and AppleDouble companions without changing source order', async () => {
  const samples = [[1024, -512]];
  const { data, companion } = appleDoubleSoundDesignerFixture(soundDesignerFixture(samples, 16, 48000));
  const raw = new File([Uint8Array.from(data)], 'Lead.SD2');
  const resource = new File([Uint8Array.from(companion)], '._Lead.SD2');
  const wav = new File(['unchanged'], 'bed.wav');
  const paired = await pairSelectedSoundDesignerForks([resource, wav, raw]);
  expect(paired.map(file => file.name)).toEqual(['bed.wav', 'Lead.SD2']);
  expect(paired[0]).toBe(wav);
  expect(decodeSoundDesignerII(new Uint8Array(await paired[1].arrayBuffer())).channels[0])
    .toEqual(Float32Array.from(samples[0], sample => sample / 32768));
  await expect(pairSelectedSoundDesignerForks([resource, wav])).rejects.toThrow(/one Lead.SD2 recording/);
  await expect(pairSelectedSoundDesignerForks([resource, raw, raw])).rejects.toThrow(/one Lead.SD2 recording/);
  await expect(pairSelectedSoundDesignerForks([resource, raw, resource])).rejects.toThrow(/one Lead.SD2 recording/);
  const fake = new File([new Uint8Array(32)], '._Lead.SD2');
  await expect(pairSelectedSoundDesignerForks([raw, fake])).rejects.toThrow(/valid AppleDouble companion/);
});

it('matches transferred SD2 fork names across Unicode normalization and case without guessing between recordings', async () => {
  const { data, companion } = appleDoubleSoundDesignerFixture(soundDesignerFixture([[1024, -512]], 16));
  const raw = new File([Uint8Array.from(data)], 'Café.SD2');
  const similar = new File([Uint8Array.from(data)], 'CAFÉ.sd2');
  const transferred = new File([Uint8Array.from(companion)], '._cafe\u0301.sd2');
  const exact = new File([Uint8Array.from(companion)], '._Café.SD2');
  const [paired] = await pairSelectedSoundDesignerForks([transferred, raw]);
  expect(paired.name).toBe(raw.name);
  expect(decodeSoundDesignerII(new Uint8Array(await paired.arrayBuffer())).channels[0])
    .toEqual(Float32Array.of(1024 / 32768, -512 / 32768));
  await expect(pairSelectedSoundDesignerForks([similar, transferred, raw])).rejects.toThrow(/one .* recording/);
  await expect(pairSelectedSoundDesignerForks([exact, raw, transferred])).rejects.toThrow(/one .* recording/);
  const selected = await pairSelectedSoundDesignerForks([similar, exact, raw]);
  expect(selected[0]).toBe(similar);
  expect(await selected[1].arrayBuffer()).toEqual(await paired.arrayBuffer());
});
