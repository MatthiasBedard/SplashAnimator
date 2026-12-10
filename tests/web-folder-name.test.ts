import { it, expect } from 'vitest';
import { webFolderName } from '../apps/editor/src/export-web-folder';

it('names the HTML export folder as typed, or after the project, with safe characters', () => {
  expect(webFolderName('', 'My film')).toBe('My film-web');
  expect(webFolderName('  Site v1.2 ', 'My film')).toBe('Site v1.2');
  expect(webFolderName('a/b:c?', 'x')).toBe('a_b_c_');
  expect(webFolderName('...', 'x')).toBe('animation-web');
  expect(webFolderName('CON', 'x')).toBe('CON-web');
  expect(webFolderName('x'.repeat(90), 'x')).toHaveLength(74);
  expect(webFolderName('', 'Ünïcode')).toBe('_n_code-web');
});
