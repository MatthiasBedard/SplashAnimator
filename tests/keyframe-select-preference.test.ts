import { expect, it } from 'vitest';
import { editorPreferenceDefaults, normalizeEditorPreferences } from '../apps/editor/src/editor-preferences';

it('leaves keyframe clicks alone by default and keeps an explicit choice', () => {
  expect(editorPreferenceDefaults.selectAllOnKeyframe).toBe(false);
  expect(normalizeEditorPreferences({}).selectAllOnKeyframe).toBe(false);
  expect(normalizeEditorPreferences({ selectAllOnKeyframe: true }).selectAllOnKeyframe).toBe(true);
  expect(normalizeEditorPreferences({ selectAllOnKeyframe: false }).selectAllOnKeyframe).toBe(false);
  for (const value of ['true', 1, null, {}]) expect(normalizeEditorPreferences({ selectAllOnKeyframe: value }).selectAllOnKeyframe).toBe(false);
});
