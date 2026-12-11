import { describe, expect, it } from 'vitest';
import { moveToolbarTool, normalizeToolbarLayout, setToolbarToolShown, TOOLBAR_DEFAULTS, toolbarTools } from '../apps/editor/src/toolbar-layout';

describe('toolbar layout', () => {
  it('fills in missing and unknown values with the defaults', () => {
    expect(normalizeToolbarLayout(undefined)).toEqual(TOOLBAR_DEFAULTS);
    const layout = normalizeToolbarLayout({ order: ['brush', 'nope', 'brush'], hidden: ['zoom', 'select', 'x'], iconSize: 'huge', columns: 7 });
    expect(layout.order[0]).toBe('brush');
    expect(layout.order).toHaveLength(TOOLBAR_DEFAULTS.order.length);
    expect(new Set(layout.order).size).toBe(layout.order.length);
    expect(layout.hidden).toEqual(['zoom']);
    expect(layout.iconSize).toBe('medium');
    expect(layout.columns).toBe(0);
  });

  it('moves tools and leaves hidden ones off the toolbar', () => {
    let layout = moveToolbarTool(TOOLBAR_DEFAULTS, 'subselect', -1);
    expect(layout.order.slice(0, 2)).toEqual(['subselect', 'select']);
    expect(moveToolbarTool(layout, 'subselect', -1)).toBe(layout);
    layout = setToolbarToolShown(layout, 'lasso', false);
    expect(toolbarTools(layout).map(tool => tool.id)).not.toContain('lasso');
    expect(setToolbarToolShown(layout, 'select', false)).toBe(layout);
    expect(setToolbarToolShown(layout, 'lasso', true).hidden).toEqual([]);
  });
});
