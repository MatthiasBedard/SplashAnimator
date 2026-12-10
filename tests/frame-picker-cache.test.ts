import { describe, expect, it } from 'vitest';
import type { SymbolDefinition } from '../packages/document/src';
import {
  FramePickerCache,
  framePickerCells,
  framePickerRenderSize,
  symbolContentVersion,
  symbolDependencies,
} from '../apps/editor/src/frame-picker-cache';

function symbol(id: string, extra: Partial<SymbolDefinition> = {}): SymbolDefinition {
  return { id, name: id, width: 10, height: 10, shapes: [], ...extra };
}
const nested = (symbolId: string) => ({ id: 'n-' + symbolId, kind: 'symbol', symbolId, x: 0, y: 0 }) as never;

describe('framePickerCells', () => {
  const walk = symbol('walk', {
    timeline: {
      duration: 6,
      keys: [{ frame: 3, shapes: [] }],
      frameLabels: [{ frame: 3, name: 'step' }, { frame: 5, name: 'end' }],
      layers: [{ id: 'l', name: 'L', visible: true, locked: false, keys: [{ frame: 0, shapes: [] }, { frame: 1, shapes: [] }, { frame: 2, shapes: [] }, { frame: 4, shapes: [] }], liveMotionSpans: [{ start: 1, end: 4 } as never] }],
    },
  });
  it('lists every frame with labels', () => {
    const cells = framePickerCells(walk, 'all');
    expect(cells.map((cell) => cell.frame)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(cells[3]).toEqual({ frame: 3, keyframe: true, label: 'step' });
  });
  it('leaves baked live tween in-betweens out of keyframes', () => {
    expect(framePickerCells(walk, 'keyframes').map((cell) => cell.frame)).toEqual([0, 1, 3, 4]);
  });
  it('lists labelled frames only', () => {
    expect(framePickerCells(walk, 'labels').map((cell) => cell.label)).toEqual(['step', 'end']);
  });
  it('treats a symbol without a timeline as one frame', () => {
    expect(framePickerCells(symbol('still'), 'all')).toEqual([{ frame: 0, keyframe: true }]);
  });
});

describe('symbolContentVersion', () => {
  it('changes when a nested symbol changes, not when an unrelated one does', () => {
    const inner = symbol('inner'), outer = symbol('outer', { shapes: [nested('inner')] }), other = symbol('other');
    const project = { symbols: [outer, inner, other], assets: [] };
    expect(symbolDependencies(project, 'outer').sort()).toEqual(['inner', 'outer']);
    const before = symbolContentVersion(project, 'outer');
    other.width = 99;
    expect(symbolContentVersion(project, 'outer')).toBe(before);
    inner.width = 99;
    expect(symbolContentVersion(project, 'outer')).not.toBe(before);
  });
  it('survives nesting cycles', () => {
    const a = symbol('a', { shapes: [nested('b')] }), b = symbol('b', { shapes: [nested('a')] });
    expect(symbolDependencies({ symbols: [a, b] }, 'a').sort()).toEqual(['a', 'b']);
  });
});

describe('FramePickerCache', () => {
  const thumb = (bytes = 10) => {
    const value = { bytes, disposed: false, dispose: () => { value.disposed = true; } };
    return value;
  };
  it('keeps other symbols when switching, and drops a symbol whose version changed', () => {
    const cache = new FramePickerCache<ReturnType<typeof thumb>>();
    const a = thumb(), b = thumb();
    cache.set('a', 'v1', 0, 64, a);
    cache.set('b', 'v1', 0, 64, b);
    expect(cache.get('a', 'v1', 0, 64)).toBe(a);
    expect(cache.get('a', 'v2', 0, 64)).toBeUndefined();
    cache.set('a', 'v2', 1, 64, thumb());
    expect(a.disposed).toBe(true);
    expect(cache.get('b', 'v1', 0, 64)).toBe(b);
  });
  it('evicts the least recently shown symbol but never a pinned one', () => {
    const cache = new FramePickerCache<ReturnType<typeof thumb>>({ maxBytes: 25 });
    cache.set('pinned', 'v', 0, 64, thumb());
    cache.pin('pinned');
    cache.set('old', 'v', 0, 64, thumb());
    cache.set('new', 'v', 0, 64, thumb());
    expect(cache.symbols.sort()).toEqual(['new', 'pinned']);
    expect(cache.bytes).toBe(20);
  });
  it('drops idle symbols on sweep', () => {
    let now = 0;
    const cache = new FramePickerCache<ReturnType<typeof thumb>>({ idleMs: 100, now: () => now });
    cache.set('a', 'v', 0, 64, thumb());
    now = 50;
    cache.set('b', 'v', 0, 64, thumb());
    now = 120;
    cache.sweep();
    expect(cache.symbols).toEqual(['b']);
  });
  it('offers the nearest size while the right one renders', () => {
    const cache = new FramePickerCache<ReturnType<typeof thumb>>();
    const big = thumb();
    cache.set('a', 'v', 0, 256, big);
    expect(cache.nearest('a', 'v', 0, 128)).toBe(big);
    expect(framePickerRenderSize(100, 2)).toBe(256);
    expect(framePickerRenderSize(40)).toBe(64);
  });
});
