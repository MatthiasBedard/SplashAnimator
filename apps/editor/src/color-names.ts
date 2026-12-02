import knownColors from './known-colors.json';

const KNOWN: Readonly<Record<string, string>> = knownColors;
export type BasicColor =
  'Black' | 'White' | 'Red' | 'Green' | 'Yellow' | 'Blue' | 'Brown' | 'Orange' | 'Pink' | 'Purple' | 'Gray';

/** The standard name of an exact opaque color (the CSS/X11 named colors), if it has one. */
export function knownColorName(color: string): string | undefined {
  const hex = color.toLowerCase();
  if (hex.length === 9 && !hex.endsWith('ff')) return undefined;
  return KNOWN[hex.slice(0, 7)];
}

/** Which of the eleven basic color terms a color is mostly. */
export function basicColorName(color: string): BasicColor {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min;
  const l = (max + min) / 2;
  const s = chroma === 0 ? 0 : chroma / (1 - Math.abs(2 * l - 1));
  if (max < 0.13) return 'Black';
  // Near-neutral colors are black, white or gray by lightness.
  if (chroma < 0.08 || s < 0.12) return l > 0.9 ? 'White' : l < 0.16 ? 'Black' : 'Gray';
  if (l > 0.96) return 'White';
  let h = 0;
  if (max === r) h = ((g - b) / chroma) % 6;
  else if (max === g) h = (b - r) / chroma + 2;
  else h = (r - g) / chroma + 4;
  h = (h * 60 + 360) % 360;
  if (h < 15 || h >= 345) {
    if (l > 0.8) return 'Pink';
    return s < 0.45 && l < 0.6 ? 'Brown' : 'Red';
  }
  if (h < 45) {
    if (l < 0.4 || (s < 0.5 && l < 0.65)) return 'Brown';
    return 'Orange';
  }
  if (h < 70) {
    if (l < 0.32) return h < 55 ? 'Brown' : 'Green';
    return 'Yellow';
  }
  // Teal and turquoise read as blue-green; they fall to Blue from about 170°.
  if (h < 170) return 'Green';
  // Violet starts just past pure blue (240°).
  if (h < 243) return 'Blue';
  if (h < 290) return 'Purple';
  return l >= 0.45 && s >= 0.5 ? 'Pink' : 'Purple';
}

/**
 * Text for a swatch in the color-blind palette: a color with a standard name
 * shows that name; any other color shows its basic color, then its hex code.
 */
export function swatchLabel(color: string): { name: string; hex?: string } {
  const known = knownColorName(color);
  return known ? { name: known } : { name: basicColorName(color), hex: color.toUpperCase() };
}
