import { DEFAULT_TRACE_OPTIONS } from '../../../packages/geometry/src/bitmap-trace';
import type { BitmapTraceSettings } from './bitmap-trace';

export type TracePreset = { id: string; name: string; hint: string; settings: BitmapTraceSettings };
const base: BitmapTraceSettings = { ...DEFAULT_TRACE_OPTIONS, detail: 512 };
// Photos have no flat colors to protect: every shade counts and soft edges are part of the picture.
const photo = { colorMerge: 0, edgeCleanup: 'off' } as const;

/** Starting points for common kinds of artwork; any change afterwards makes the settings Custom. */
export const TRACE_PRESETS: readonly TracePreset[] = [
  { id: 'default', name: 'Default', hint: 'Balanced color trace for most images.', settings: base },
  { id: 'logo', name: 'Logo', hint: 'A few flat colors with crisp corners and straight edges.',
    settings: { ...base, detail: 1024, colors: 8, noise: 8, curveFit: 'tight', corners: 'many', colorMerge: 12, straighten: true } },
  { id: 'logo-bw', name: 'Black and white logo', hint: 'One ink color with crisp corners; white stays empty.',
    settings: { ...base, detail: 1024, mode: 'blackwhite', threshold: 128, noise: 8, curveFit: 'tight', corners: 'many', ignoreWhite: true, straighten: true } },
  { id: 'line-art', name: 'Line art and sketches', hint: 'Smooth ink lines from drawings and scans; paper stays empty.',
    settings: { ...base, detail: 1024, mode: 'blackwhite', threshold: 150, noise: 16, curveFit: 'normal', corners: 'normal', ignoreWhite: true, denoise: 'low' } },
  { id: 'silhouette', name: 'Silhouette', hint: 'A single solid shape from the darker parts of the image.',
    settings: { ...base, mode: 'blackwhite', threshold: 200, noise: 40, curveFit: 'smooth', corners: 'few', ignoreWhite: true } },
  { id: 'illustration', name: 'Illustration and cartoons', hint: 'Flat color areas with clean outlines.',
    settings: { ...base, detail: 1024, colors: 16, noise: 8, curveFit: 'tight', corners: 'normal', colorMerge: 10 } },
  { id: 'scan', name: 'Scanned or compressed artwork', hint: 'Flat artwork from a scan, screenshot or JPEG: grain and blocks are cleaned up first.',
    settings: { ...base, detail: 1024, colors: 12, noise: 12, curveFit: 'normal', corners: 'normal', colorMerge: 18, denoise: 'medium', edgeCleanup: 'strong' } },
  { id: 'painting', name: 'Painting', hint: 'Soft, painterly color regions with smooth edges.',
    settings: { ...base, colors: 24, noise: 20, curveFit: 'very-smooth', corners: 'few', denoise: 'low' } },
  { id: 'photo-low', name: 'Photo (low fidelity)', hint: 'A simplified, poster-like photo with fewer shapes.',
    settings: { ...base, ...photo, colors: 16, noise: 24, curveFit: 'smooth', corners: 'few', denoise: 'low' } },
  { id: 'photo-high', name: 'Photo (high fidelity)', hint: 'Many colors and fine detail; produces large artwork.',
    settings: { ...base, ...photo, detail: 1024, colors: 64, noise: 4, curveFit: 'tight', corners: 'normal' } },
  { id: 'photo-max', name: 'Photo (most colors)', hint: 'Up to 256 colors for smooth shading; slow to trace and heavy to edit.',
    settings: { ...base, ...photo, detail: 1024, colors: 256, noise: 6, curveFit: 'normal', corners: 'normal' } },
  { id: 'grayscale', name: 'Grayscale', hint: 'Shades of gray, like a tonal print.',
    settings: { ...base, mode: 'grayscale', colors: 8, noise: 8 } },
  { id: 'pixel-art', name: 'Pixel art', hint: 'Exact colors and square pixel edges, for sprites and icons.',
    settings: { ...base, ...photo, colors: 64, noise: 0, curveFit: 'pixels', corners: 'many', method: 'abutting' } },
];

const same = (a: unknown, b: unknown) => Array.isArray(a) && Array.isArray(b)
  ? a.length === b.length && a.every((item, index) => item === b[index]) : a === b;
export const sameSettings = (a: BitmapTraceSettings, b: BitmapTraceSettings) =>
  (Object.keys(a) as (keyof BitmapTraceSettings)[]).every(key => same(a[key], b[key]));
export const presetFor = (settings: BitmapTraceSettings) => TRACE_PRESETS.find(preset => sameSettings(preset.settings, settings));
