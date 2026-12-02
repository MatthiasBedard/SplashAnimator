import { loadSwatches, normalizeSwatch, SWATCH_KEY } from './color-swatches';
export { swapSwatches } from './color-swatches';

/** The saved swatch palette, shared by the Color panel and the color picker. */
export const palette = $state({ colors: loadSwatches(globalThis.localStorage ?? { getItem: () => null }) });

export function savePalette(next: string[]) {
  const colors = next.map(color => normalizeSwatch(color)).filter((color): color is string => !!color);
  palette.colors = colors.filter((color, index) => colors.indexOf(color) === index);
  try { localStorage.setItem(SWATCH_KEY, JSON.stringify(palette.colors)); }
  catch { /* Keep session swatches available when storage is unavailable. */ }
}
