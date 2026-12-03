export type SpeakerBitmapLayout = { channels: number; centers: readonly number[]; surroundPairs: number; firstSurround?: number; lfe?: number };
// Channel indices follow the bit order shared by WAVEFORMATEXTENSIBLE and Core Audio.
// Wide and height pairs feed the corresponding stereo sides along with the surrounds.
// LFE never feeds stereo.
const speakerBitmapLayouts: ReadonlyMap<number, SpeakerBitmapLayout> = new Map([
  [0x00b, { channels: 3, centers: [], surroundPairs: 0, lfe: 2 }], // 2.1
  [0x007, { channels: 3, centers: [2], surroundPairs: 0 }], // Front center
  [0x103, { channels: 3, centers: [2], surroundPairs: 0 }], // Back center
  [0x00f, { channels: 4, centers: [2], surroundPairs: 0, lfe: 3 }], // 3.1
  [0x107, { channels: 4, centers: [2, 3], surroundPairs: 0 }], // Front and back centers
  [0x10f, { channels: 5, centers: [2, 4], surroundPairs: 0, lfe: 3 }], // 4.1
  [0x033, { channels: 4, centers: [], surroundPairs: 1, firstSurround: 2 }], // Quadraphonic
  [0x2d033, { channels: 8, centers: [], surroundPairs: 3, firstSurround: 2 }], // Cube
  [0x603, { channels: 4, centers: [], surroundPairs: 1, firstSurround: 2 }], // Quadraphonic (side)
  [0x037, { channels: 5, centers: [2], surroundPairs: 1, firstSurround: 3 }],
  [0x607, { channels: 5, centers: [2], surroundPairs: 1, firstSurround: 3 }],
  [0x03f, { channels: 6, centers: [2], surroundPairs: 1, firstSurround: 4, lfe: 3 }],
  [0x60f, { channels: 6, centers: [2], surroundPairs: 1, firstSurround: 4, lfe: 3 }],
  [0x137, { channels: 6, centers: [2, 5], surroundPairs: 1, firstSurround: 3 }], // Hexagonal
  [0x707, { channels: 6, centers: [2, 3], surroundPairs: 1, firstSurround: 4 }], // 6.0
  [0x6c3, { channels: 6, centers: [], surroundPairs: 2, firstSurround: 2 }], // 6.0(front)
  [0x13f, { channels: 7, centers: [2, 6], surroundPairs: 1, firstSurround: 4, lfe: 3 }], // 6.1(back)
  [0x70f, { channels: 7, centers: [2, 4], surroundPairs: 1, firstSurround: 5, lfe: 3 }], // 6.1
  [0x637, { channels: 7, centers: [2], surroundPairs: 2, firstSurround: 3 }], // 7.0
  [0x6c7, { channels: 7, centers: [2], surroundPairs: 2, firstSurround: 3 }], // 7.0(front)
  [0x63f, { channels: 8, centers: [2], surroundPairs: 2, firstSurround: 4, lfe: 3 }],
  [0x0ff, { channels: 8, centers: [2], surroundPairs: 2, firstSurround: 4, lfe: 3 }], // 7.1 wide with back surrounds
  [0x6cf, { channels: 8, centers: [2], surroundPairs: 2, firstSurround: 4, lfe: 3 }], // 7.1 wide with side surrounds
  [0x503f, { channels: 8, centers: [2], surroundPairs: 2, firstSurround: 4, lfe: 3 }], // 5.1.2 with back surrounds
  [0x560f, { channels: 8, centers: [2], surroundPairs: 2, firstSurround: 4, lfe: 3 }], // 5.1.2 with side surrounds
  [0x2d03f, { channels: 10, centers: [2], surroundPairs: 3, firstSurround: 4, lfe: 3 }], // 5.1.4 with back surrounds
  [0x2d60f, { channels: 10, centers: [2], surroundPairs: 3, firstSurround: 4, lfe: 3 }], // 5.1.4 with side surrounds
  [0x563f, { channels: 10, centers: [2], surroundPairs: 3, firstSurround: 4, lfe: 3 }], // 7.1.2
  [0x2d63f, { channels: 12, centers: [2], surroundPairs: 4, firstSurround: 4, lfe: 3 }], // 7.1.4
]);

export function speakerBitmapLayout(bitmap: number, channels: number) {
  const layout = speakerBitmapLayouts.get(bitmap);
  return layout?.channels === channels ? layout : undefined;
}

/** Mix in the source precision, then round once to the project's PCM16 precision. */
export function downmixSpeakerBitmap(start: number, frames: number, width: number, layout: SpeakerBitmapLayout,
  read: (at: number) => number, pcm16Scale: number, validateLfe: boolean, sourceOrder?: readonly number[],
) {
  const left = new Float32Array(frames), right = new Float32Array(frames);
  const { channels, centers, surroundPairs, firstSurround = 0, lfe } = layout;
  const offset = (channel: number) => (sourceOrder?.[channel] ?? channel) * width;
  const leftOffset = offset(0), rightOffset = offset(1);
  const centerOffsets = centers.map(offset);
  const lfeOffset = validateLfe && lfe !== undefined ? offset(lfe) : undefined;
  const pairs = Array.from({ length: surroundPairs }, (_, i) =>
    [offset(firstSurround + 2 * i), offset(firstSurround + 2 * i + 1)] as const);
  const centerGain = Math.SQRT1_2;
  const surroundGain = surroundPairs >= 2 ? 0.5 : Math.SQRT1_2;
  const headroom = (1 + centers.length * centerGain + surroundPairs * surroundGain) * pcm16Scale;
  const quantize = (sample: number) => Math.min(32767, Math.max(-32768, Math.round(sample / headroom))) / 32768 || 0;
  for (let frame = 0, at = start; frame < frames; frame++, at += channels * width) {
    // Validate the omitted LFE as well as the channels used in the mix.
    if (lfeOffset !== undefined) read(at + lfeOffset);
    let center = 0;
    for (const delta of centerOffsets) center += centerGain * read(at + delta);
    let leftSurround = 0, rightSurround = 0;
    for (const [leftDelta, rightDelta] of pairs) {
      leftSurround += read(at + leftDelta);
      rightSurround += read(at + rightDelta);
    }
    left[frame] = quantize(read(at + leftOffset) + center + surroundGain * leftSurround);
    right[frame] = quantize(read(at + rightOffset) + center + surroundGain * rightSurround);
  }
  return [left, right];
}
