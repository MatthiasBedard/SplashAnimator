import { expect, it } from 'vitest';
import { editorPreferenceDefaults, normalizeEditorPreferences } from '../apps/editor/src/editor-preferences';

it('keeps view cache settings within their ranges', () => {
  expect(editorPreferenceDefaults).toMatchObject({ viewCache: true, viewSettleDelay: 150, viewCacheMargin: 24, selectionOutlineCacheFrom: 64 });
  expect(normalizeEditorPreferences({ viewCache: false, viewSettleDelay: 600, viewCacheMargin: 8, selectionOutlineCacheFrom: 500 }))
    .toMatchObject({ viewCache: false, viewSettleDelay: 600, viewCacheMargin: 8, selectionOutlineCacheFrom: 500 });
  expect(normalizeEditorPreferences({ viewSettleDelay: 120.4, viewCacheMargin: 0 })).toMatchObject({ viewSettleDelay: 120, viewCacheMargin: 0 });
  for (const bad of [-1, 1e9, NaN, '200', null])
    expect(normalizeEditorPreferences({ viewSettleDelay: bad, viewCacheMargin: bad, selectionOutlineCacheFrom: bad, viewCache: bad }))
      .toMatchObject({ viewCache: true, viewSettleDelay: 150, viewCacheMargin: 24, selectionOutlineCacheFrom: 64 });
});

it('keeps the Brush preview resolution to its choices', () => {
  expect(editorPreferenceDefaults.brushPreviewScale).toBe(1);
  for (const scale of [1, 0.5, 0.25] as const) expect(normalizeEditorPreferences({ brushPreviewScale: scale }).brushPreviewScale).toBe(scale);
  for (const bad of [0, 0.3, 2, '0.5', null]) expect(normalizeEditorPreferences({ brushPreviewScale: bad }).brushPreviewScale).toBe(1);
});
