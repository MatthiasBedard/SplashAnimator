import { it, expect } from 'vitest';
import { History, newProject } from '../packages/document/src';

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
