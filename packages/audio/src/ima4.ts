export const ima4FramesPerPacket = 64;
export const ima4BytesPerPacket = 34;

const quantizerSteps = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31,
  34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
  157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544,
  598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707,
  1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871,
  5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635,
  13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const stepChanges = [-1, -1, -1, -1, 2, 4, 6, 8];

/** Decode fixed Apple IMA4 packets. The AIFF-C caller validates the size and PCM budget. */
export function decodeIma4Packets(input: DataView, audioOffset: number, channels: Float32Array[]) {
  const packetWidth = channels.length * ima4BytesPerPacket;
  for (const [channel, samples] of channels.entries()) {
    let stepIndex = 0;
    let prediction = 0;
    for (let first = 0, packet = audioOffset + channel * ima4BytesPerPacket;
      first < samples.length; first += ima4FramesPerPacket, packet += packetWidth) {
      const header = input.getInt16(packet);
      const packetIndex = header & 127;
      const packetPrediction = header & ~127;
      if (packetIndex >= quantizerSteps.length) throw new Error('Invalid AIFF-C ima4 packet step index.');
      // A matching header can represent the previous prediction with its low seven bits omitted.
      if (packetIndex !== stepIndex || Math.abs(packetPrediction - prediction) > 127) {
        stepIndex = packetIndex;
        prediction = packetPrediction;
      }

      for (let sample = 0; sample < ima4FramesPerPacket; sample++) {
        const packed = input.getUint8(packet + 2 + (sample >> 1));
        const code = (packed >> ((sample & 1) * 4)) & 15;
        const magnitude = code & 7;
        const step = quantizerSteps[stepIndex];
        let difference = step >> 3;
        if (magnitude & 1) difference += step >> 2;
        if (magnitude & 2) difference += step >> 1;
        if (magnitude & 4) difference += step;
        prediction += code & 8 ? -difference : difference;
        prediction = Math.min(32767, Math.max(-32768, prediction));
        stepIndex = Math.min(88, Math.max(0, stepIndex + stepChanges[magnitude]));
        samples[first + sample] = prediction / 32768;
      }
    }
  }
}

/** Decode headerless ADP4. Each channel contributes a byte containing two successive samples. */
export function decodeAdp4(input: DataView, audioOffset: number, channels: Float32Array[]) {
  for (const [channel, samples] of channels.entries()) {
    let stepIndex = 0;
    let prediction = 0;
    for (let sample = 0; sample < samples.length; sample++) {
      const at = audioOffset + (sample >> 1) * channels.length + channel;
      const code = (input.getUint8(at) >> ((sample & 1) * 4)) & 15;
      const magnitude = code & 7;
      // ADP4 rounds the combined delta once, unlike the Apple packet decoder.
      const delta = ((2 * magnitude + 1) * quantizerSteps[stepIndex]) >> 3;
      prediction += code & 8 ? -delta : delta;
      prediction = Math.min(32767, Math.max(-32768, prediction));
      stepIndex = Math.min(88, Math.max(0, stepIndex + stepChanges[magnitude]));
      samples[sample] = prediction / 32768;
    }
  }
}
