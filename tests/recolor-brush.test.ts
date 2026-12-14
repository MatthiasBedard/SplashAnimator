import { describe, it, expect } from 'vitest';
import { RECOLOR_DEFAULTS, recolorStroke, shadeAmount, shadeLevel, shadeRange, shadeSwatches }
  from '../apps/editor/src/recolor-brush';
import { normalizeQuickMenu, quickMenuChoices, quickMenuFor } from '../apps/editor/src/quick-menu';
import { TOOL_PROPERTIES } from '../apps/editor/src/tool-properties';

describe('Replace and shade brush settings', () => {
  it('offers three darker and three lighter shades by default', () => {
    expect(RECOLOR_DEFAULTS.range).toBe(3);
    const swatches = shadeSwatches({ scope: 'color', target: '#ff8000', range: 3, step: 10 });
    expect(swatches.map((s) => s.level)).toEqual([-3, -2, -1, 0, 1, 2, 3]);
    expect(swatches.map((s) => s.color)).toEqual(
      ['#b35a00', '#cc6600', '#e67300', '#ff8000', '#ff8d1a', '#ff9933', '#ffa64d']);
    // Without a chosen color the shades are shown on a middle gray.
    expect(shadeSwatches({ scope: 'all', target: '#ff8000', range: 1, step: 50 }).map((s) => s.color))
      .toEqual(['#404040', '#808080', '#c0c0c0']);
  });
  it('keeps the range, the chosen shade and the step in bounds', () => {
    expect(shadeRange(0)).toBe(1);
    expect(shadeRange(99)).toBe(10);
    expect(shadeRange(NaN)).toBe(3);
    expect(shadeLevel(3, 2)).toBe(2);
    expect(shadeLevel(-5, 2)).toBe(-2);
    expect(shadeLevel(0, 2)).toBe(-1);
    expect(shadeAmount(2, 10)).toBeCloseTo(0.2);
    expect(shadeAmount(-3, 50)).toBe(-1);
  });
  it('replaces with the fill color, over one color or all', () => {
    const settings = { ...RECOLOR_DEFAULTS, target: '#FF8000', tolerance: 12 };
    expect(recolorStroke(settings, '#00aa00')).toEqual({ fill: '#00aa00', recolor: {}, label: 'Replace color' });
    expect(recolorStroke({ ...settings, scope: 'color' }, '#00aa00')).toEqual(
      { fill: '#00aa00', recolor: { target: '#ff8000', tolerance: 12 }, label: 'Replace color' });
  });
  it('shades one chosen color to one color, drawn in that color', () => {
    const settings = { ...RECOLOR_DEFAULTS, mode: 'shade' as const, scope: 'color' as const, level: 2 };
    expect(recolorStroke(settings, '#00aa00')).toEqual(
      { fill: '#ff9933', recolor: { target: '#ff8000', tolerance: 0 }, label: 'Shade color' });
  });
  it('shades all colors each from its own, drawn as see-through black or white of that strength', () => {
    const settings = { ...RECOLOR_DEFAULTS, mode: 'shade' as const };
    expect(recolorStroke({ ...settings, level: -2 }, '#00aa00')).toEqual(
      { fill: '#00000033', recolor: { shade: -0.2 }, label: 'Shade colors' });
    expect(recolorStroke({ ...settings, level: 3 }, '#00aa00')).toEqual(
      { fill: '#ffffff4d', recolor: { shade: 0.30000000000000004 }, label: 'Shade colors' });
  });
  it('has the Brush settings that shape a stroke, and its own Quick Menu', () => {
    const brush = new Set<string>(TOOL_PROPERTIES.brush);
    const shared = TOOL_PROPERTIES.shade.filter((id) => brush.has(id));
    expect(shared).toEqual(TOOL_PROPERTIES.brush.filter((id) =>
      !['brushPaintMode', 'coveredLines', 'brushObjects', 'contactOpacity'].includes(id)));
    const choices = new Set(quickMenuChoices('shade').map(([id]) => id));
    expect(quickMenuFor({}, 'shade').every((id) => choices.has(id))).toBe(true);
    expect(normalizeQuickMenu({ shade: ['recolorShade', 'brushPaintMode'] }).shade).toEqual(['recolorShade']);
  });
});
