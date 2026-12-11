import { describe, expect, it } from 'vitest';
import {
  QUICK_MENU_DEFAULTS, moveQuickMenuItem, normalizeQuickMenu, quickMenuChoices, quickMenuFor, quickMenuTools,
  resetQuickMenuTool, toggleQuickMenuItem,
} from '../apps/editor/src/quick-menu';

describe('quick menu choices', () => {
  it('defaults list only items each tool offers', () => {
    for (const tool of quickMenuTools) {
      const offered = new Set(quickMenuChoices(tool).map(([id]) => id));
      for (const item of QUICK_MENU_DEFAULTS[tool]) expect(offered.has(item), `${tool}:${item}`).toBe(true);
    }
  });
  it('uses the defaults the user asked for', () => {
    expect(quickMenuFor({}, 'select')).toEqual(['selectionLayers', 'gesture', 'snap', 'snapDistance']);
    expect(quickMenuFor({}, 'star')).toEqual(['strokeWidth', 'starPoints', 'innerRadius', 'snap', 'snapDistance']);
    expect(quickMenuFor({}, 'eraser')).toEqual(['eraserSize', 'eraserMode', 'eraserSimplify', 'eraserOptimize']);
  });
  it('keeps saved choices that are valid and drops the rest', () => {
    expect(normalizeQuickMenu({ line: ['snap', 'snap', 'nope', 3, 'strokeWidth'], unknown: ['x'], pen: 'bad' }))
      .toEqual({ line: ['snap', 'strokeWidth'] });
    expect(normalizeQuickMenu(null)).toEqual({});
    expect(normalizeQuickMenu({ hand: [] })).toEqual({ hand: [] });
  });
  it('shows, hides, reorders and resets items', () => {
    let layout = toggleQuickMenuItem({}, 'line', 'snap');
    expect(quickMenuFor(layout, 'line')).toEqual(['strokeWidth', 'snapDistance']);
    layout = toggleQuickMenuItem(layout, 'line', 'snap');
    expect(quickMenuFor(layout, 'line')).toEqual(['strokeWidth', 'snapDistance', 'snap']);
    layout = moveQuickMenuItem(layout, 'line', 'snap', -1);
    expect(quickMenuFor(layout, 'line')).toEqual(['strokeWidth', 'snap', 'snapDistance']);
    expect(moveQuickMenuItem(layout, 'line', 'strokeWidth', -1)).toBe(layout);
    expect(quickMenuFor(resetQuickMenuTool(layout, 'line'), 'line')).toEqual(QUICK_MENU_DEFAULTS.line);
  });
});

describe('tool properties', () => {
  it('give every tool a panel title from its name and Quick Menu names from its panel', async () => {
    const { toolName, TOOL_PROPERTY_DEFS } = await import('../apps/editor/src/tool-properties');
    expect(toolName('subselect')).toBe('Subselection');
    expect(quickMenuChoices('line')).toEqual([
      ['strokeWidth', TOOL_PROPERTY_DEFS.strokeWidth.label], ['snap', 'Snap to artwork'], ['snapDistance', 'Snap distance'],
    ]);
  });
});

describe('Quick Menu shortcut buttons', () => {
  it('keeps known commands once each, in order, and orders and removes them', async () => {
    const { normalizeQuickMenuShortcuts, toggleQuickMenuShortcut, moveQuickMenuShortcut } = await import('../apps/editor/src/quick-menu');
    const saved = normalizeQuickMenuShortcuts({ actions: ['save', 'nope', 'tool:pen', 'save'], first: true });
    expect(saved).toEqual({ actions: ['save', 'tool:pen'], first: true });
    expect(normalizeQuickMenuShortcuts('x')).toEqual({ actions: [], first: false });
    expect(moveQuickMenuShortcut(saved, 'tool:pen', -1).actions).toEqual(['tool:pen', 'save']);
    expect(moveQuickMenuShortcut(saved, 'save', -1)).toBe(saved);
    expect(toggleQuickMenuShortcut(saved, 'save').actions).toEqual(['tool:pen']);
    expect(toggleQuickMenuShortcut(saved, 'undo').actions).toEqual(['save', 'tool:pen', 'undo']);
  });
  it('lets a button press run its command through the shortcut lookup', async () => {
    // Node has no KeyboardEvent; a plain event stands in for it.
    globalThis.KeyboardEvent ??= class extends Event {} as unknown as typeof KeyboardEvent;
    const { shortcutForKey, shortcutPress } = await import('../apps/editor/src/editor-shortcuts');
    expect(shortcutForKey(shortcutPress('addLayer'), {})).toBe('addLayer');
  });
});
