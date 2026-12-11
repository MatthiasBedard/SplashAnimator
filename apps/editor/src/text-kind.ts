import type { Project, Vector } from '../../../packages/document/src';

/** Static, Dynamic or Input text, as in Flash: Dynamic text shows values that scripts set, and
 * Input text can also be typed into while the movie plays. Both need an instance name. */
export type TextKind = 'static' | 'dynamic' | 'input';

export function textKind(text: Pick<NonNullable<Vector['text']>, 'dynamicBinding' | 'input'> | undefined): TextKind {
  return !text?.dynamicBinding ? 'static' : text.input ? 'input' : 'dynamic';
}

/** The first of text1, text2… that no text in the project uses as its instance name. */
export function unusedTextBinding(project: Project) {
  const used = new Set([...JSON.stringify(project).matchAll(/"dynamicBinding":"(\w+)"/g)].map(match => match[1]));
  let n = 1;
  while (used.has(`text${n}`)) n++;
  return `text${n}`;
}
