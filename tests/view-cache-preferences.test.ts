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
