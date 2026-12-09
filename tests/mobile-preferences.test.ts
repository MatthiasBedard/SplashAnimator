import { expect, it } from 'vitest';
import { editorPreferenceDefaults, normalizeEditorPreferences, preferenceDefaults, savedEditorPreferences }
  from '../apps/editor/src/editor-preferences';

it('one finger draws on mobile and pans elsewhere by default', () => {
  expect(preferenceDefaults(true).singleTouch).toBe('tool');
  expect(preferenceDefaults(false).singleTouch).toBe('pan');
  expect(editorPreferenceDefaults.singleTouch).toBe('pan');
  expect(savedEditorPreferences(null, true).singleTouch).toBe('tool');
  expect(savedEditorPreferences(null, false).singleTouch).toBe('pan');
  for (const mode of ['pan', 'tool', 'ignore'] as const) {
    expect(savedEditorPreferences({ singleTouch: mode, mobileTouchDefaults: true }, true).singleTouch).toBe(mode);
    expect(savedEditorPreferences({ singleTouch: mode, mobileTouchDefaults: true }, false).singleTouch).toBe(mode);
  }
  expect(normalizeEditorPreferences({ singleTouch: 'other' }, preferenceDefaults(true)).singleTouch).toBe('tool');
});

it('moves mobile preferences saved under the old pan default to drawing once', () => {
  expect(savedEditorPreferences({ singleTouch: 'pan', pinchZoom: false }, true)).toMatchObject({ singleTouch: 'tool', pinchZoom: false });
  expect(savedEditorPreferences({ singleTouch: 'pan' }, false).singleTouch).toBe('pan');
  const saved = savedEditorPreferences({ singleTouch: 'pan' }, true);
  expect(saved.mobileTouchDefaults).toBe(true);
  expect(savedEditorPreferences({ ...saved, singleTouch: 'pan' }, true).singleTouch).toBe('pan');
});

it('keeps the app clear of system bars by default and keeps an explicit choice', () => {
  expect(preferenceDefaults(true).avoidSystemBars).toBe(true);
  expect(normalizeEditorPreferences({}).avoidSystemBars).toBe(true);
  expect(normalizeEditorPreferences({ avoidSystemBars: false }).avoidSystemBars).toBe(false);
  expect(normalizeEditorPreferences({ avoidSystemBars: 'no' }).avoidSystemBars).toBe(true);
});
