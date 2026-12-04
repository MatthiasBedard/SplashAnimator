export const deliveryPresets = {
  small: { label:'Small file', mbps:1, crf:28, vp8:32, mpeg:10, speed:2, interval:120, samples:1 },
  balanced: { label:'Balanced', mbps:4, crf:18, vp8:12, mpeg:4, speed:1, interval:60, samples:1 },
  high: { label:'High quality', mbps:12, crf:15, vp8:6, mpeg:2, speed:2, interval:30, samples:2 },
} as const;
export type DeliveryPreset = keyof typeof deliveryPresets;
