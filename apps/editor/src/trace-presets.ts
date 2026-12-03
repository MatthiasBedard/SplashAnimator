import { DEFAULT_TRACE_OPTIONS } from '../../../packages/geometry/src/bitmap-trace';
import type { BitmapTraceSettings } from './bitmap-trace';

export type TracePreset = { id: string; name: string; hint: string; settings: BitmapTraceSettings };
const base: BitmapTraceSettings = { ...DEFAULT_TRACE_OPTIONS, detail: 512 };

/** Starting points for common kinds of artwork; any change afterwards makes the settings Custom. */
export const TRACE_PRESETS: readonly TracePreset[] = [
  { id: 'default', name: 'Default', hint: 'Balanced color trace for most images.', settings: base },
  { id: 'logo', name: 'Logo', hint: 'A few flat colors with crisp corners.',
    settings: { ...base, detail: 1024, colors: 6, noise: 10, curveFit: 'tight', corners: 'many' } },
  { id: 'logo-bw', name: 'Black and white logo', hint: 'One ink color with crisp corners; white stays empty.',
    settings: { ...base, detail: 1024, mode: 'blackwhite', threshold: 128, noise: 10, curveFit: 'tight', corners: 'many', ignoreWhite: true } },
  { id: 'line-art', name: 'Line art and sketches', hint: 'Smooth ink lines from drawings and scans; paper stays empty.',
    settings: { ...base, detail: 1024, mode: 'blackwhite', threshold: 150, noise: 16, curveFit: 'smooth', corners: 'normal', ignoreWhite: true } },
  { id: 'silhouette', name: 'Silhouette', hint: 'A single solid shape from the darker parts of the image.',
    settings: { ...base, mode: 'blackwhite', threshold: 200, noise: 40, curveFit: 'smooth', corners: 'few', ignoreWhite: true } },
  { id: 'illustration', name: 'Illustration and cartoons', hint: 'Flat color areas with clean outlines.',
    settings: { ...base, colors: 12, noise: 12, curveFit: 'normal', corners: 'normal' } },
  { id: 'painting', name: 'Painting', hint: 'Soft, painterly color regions with smooth edges.',
    settings: { ...base, colors: 24, noise: 20, curveFit: 'very-smooth', corners: 'few' } },
  { id: 'photo-low', name: 'Photo (low fidelity)', hint: 'A simplified, poster-like photo with fewer shapes.',
    settings: { ...base, colors: 16, noise: 24, curveFit: 'smooth', corners: 'few' } },
  { id: 'photo-high', name: 'Photo (high fidelity)', hint: 'Many colors and fine detail; produces large artwork.',
    settings: { ...base, detail: 1024, colors: 48, noise: 4, curveFit: 'tight', corners: 'normal' } },
  { id: 'grayscale', name: 'Grayscale', hint: 'Shades of gray, like a tonal print.',
    settings: { ...base, mode: 'grayscale', colors: 8, noise: 8 } },
  { id: 'pixel-art', name: 'Pixel art', hint: 'Exact colors and square pixel edges, for sprites and icons.',
    settings: { ...base, colors: 64, noise: 0, curveFit: 'pixels', corners: 'many', method: 'abutting' } },
];

export const sameSettings = (a: BitmapTraceSettings, b: BitmapTraceSettings) =>
  (Object.keys(a) as (keyof BitmapTraceSettings)[]).every(key => a[key] === b[key]);
export const presetFor = (settings: BitmapTraceSettings) => TRACE_PRESETS.find(preset => sameSettings(preset.settings, settings));
