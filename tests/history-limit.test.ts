import { it, expect } from 'vitest';
import { History, newProject } from '../packages/document/src';
import { editorPreferenceDefaults, normalizeEditorPreferences } from '../apps/editor/src/editor-preferences';

// The Undo memory preference changes how much history a document keeps from the next edit on.
it('trims Undo history to a budget changed after the history was created', () => {
  const history = new History();
  const project = newProject();
  project.name = 'x'.repeat(4000);
  for (let i = 0; i < 10; i++) history.record(project, 'Edit');
  expect(history.retentionNotice).toBe('');
  history.setByteLimit(20_000);
  history.record(project, 'Edit');
  expect(history.retentionNotice).toBe('Older Undo history was trimmed.');
  expect(history.retainedBytes).toBeLessThanOrEqual(20_000);
  expect(() => history.setByteLimit(0)).toThrow('Invalid Undo history byte budget.');
});

// The Undo steps preference caps Undo and Redo separately, from the next edit on.
it('keeps at most the preferred number of Undo steps', () => {
  const history = new History();
  const projects = Array.from({ length: 120 }, (_, i) => newProject(`Step ${i}`));
  for (const project of projects) history.record(project, 'Edit');
  let current = newProject('Current'), undone = 0;
  for (let next; (next = history.undo(current)); current = next) undone++;
  expect(undone).toBe(100);
  let redone = 0;
  for (let next; (next = history.redo(current)); current = next) redone++;
  expect(redone).toBe(100);

  history.setStepLimit(5);
  history.record(projects[0], 'Edit');
  undone = 0;
  for (let next; (next = history.undo(current)); current = next) undone++;
  expect(undone).toBe(5);
  expect(() => history.setStepLimit(0)).toThrow('Invalid Undo history step limit.');
  expect(() => new History(undefined, 1.5)).toThrow('Invalid Undo history step limit.');
});

it('keeps the Undo steps preference within its range', () => {
  expect(editorPreferenceDefaults.undoHistorySteps).toBe(100);
  expect(normalizeEditorPreferences({ undoHistorySteps: 250.4 }).undoHistorySteps).toBe(250);
  expect(normalizeEditorPreferences({ undoHistorySteps: 1 }).undoHistorySteps).toBe(1);
  for (const bad of [0, -5, 1001, NaN, '200', null])
    expect(normalizeEditorPreferences({ undoHistorySteps: bad }).undoHistorySteps).toBe(100);
});
