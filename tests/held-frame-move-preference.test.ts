import { expect, it } from 'vitest';
import { editorPreferenceDefaults, normalizeEditorPreferences } from '../apps/editor/src/editor-preferences';

it('adds a keyframe at the playhead by default and keeps an explicit choice', () => {
  expect(editorPreferenceDefaults.heldFrameMove).toBe('key');
  expect(normalizeEditorPreferences({}).heldFrameMove).toBe('key');
  expect(normalizeEditorPreferences({ heldFrameMove: 'source' }).heldFrameMove).toBe('source');
  expect(normalizeEditorPreferences({ heldFrameMove: 'key' }).heldFrameMove).toBe('key');
  for (const value of ['other', 1, null, true]) expect(normalizeEditorPreferences({ heldFrameMove: value }).heldFrameMove).toBe('key');
});
