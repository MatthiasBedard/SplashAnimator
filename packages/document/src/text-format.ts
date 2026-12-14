/**
 * Paragraph formatting: Justify alignment, a first-line indent,
 * side margins and line spacing, all in pixels.
 */
export const MAX_TEXT_INDENT = 720;
export const MAX_TEXT_MARGIN = 720;
export const MIN_TEXT_LEADING = -360;
export const MAX_TEXT_LEADING = 720;

export type TextAlign = 'left' | 'center' | 'right' | 'justify';
export const TEXT_ALIGNS: readonly TextAlign[] = ['left', 'center', 'right', 'justify'];

type Formatted = { runs?: readonly unknown[]; align?: string; indent?: number; marginLeft?: number; marginRight?: number; leading?: number };

/** True when the text has paragraph formatting that only the styled-text layout draws. */
export function hasParagraphFormat(text: Formatted) {
  return text.align === 'justify' || !!text.indent || !!text.marginLeft || !!text.marginRight || !!text.leading;
}

/** True when the text is laid out span by span: mixed character styles or paragraph formatting. */
export function usesStyledLayout(text: Formatted) {
  return !!text.runs?.length || hasParagraphFormat(text);
}

const within = (value: unknown, min: number, max: number) =>
  value === undefined || (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max);

export function validParagraphFormat(text: Formatted) {
  return within(text.indent, -MAX_TEXT_INDENT, MAX_TEXT_INDENT) && within(text.marginLeft, 0, MAX_TEXT_MARGIN) &&
    within(text.marginRight, 0, MAX_TEXT_MARGIN) && within(text.leading, MIN_TEXT_LEADING, MAX_TEXT_LEADING);
}
