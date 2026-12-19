import type { ScriptPlace, SourceMapping } from './scripts';

const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Find where a place in the generated program was written. Lines and columns count from 1. */
export function locateSource(mappings: readonly SourceMapping[], line: number, column: number): { place: ScriptPlace; line: number; column: number } | undefined {
  const piece = mappings.find((m) => line - 1 >= m.line && line - 1 < m.line + m.lines);
  if (!piece) return undefined;
  const want = line - 1 - piece.line;
  let source = 0, sourceColumn = 0, found: [number, number] | undefined;
  const rows = piece.mappings.split(';');
  for (let row = 0; row <= want && row < rows.length; row++) {
    let generated = 0;
    for (const segment of rows[row].split(',')) {
      if (!segment) continue;
      const values: number[] = [];
      let value = 0, shift = 0;
      for (const c of segment) {
        const digit = digits.indexOf(c);
        value |= (digit & 31) << shift;
        if (digit & 32) shift += 5;
        else {
          values.push(value & 1 ? -(value >> 1) : value >> 1);
          value = shift = 0;
        }
      }
      generated += values[0];
      if (values.length < 4) continue;
      source += values[2];
      sourceColumn += values[3];
      if (row === want && (generated <= column - 1 || !found)) found = [source, sourceColumn];
    }
  }
  if (!found) return undefined;
  let part = piece.parts[0];
  for (const p of piece.parts) if (p.line <= found[0]) part = p;
  return { place: part.place, line: found[0] - part.line + 1, column: found[1] + 1 };
}
/** A place in words: 'Hero.ts' or 'Scene 1, frame 3'. */
export function placeName(place: ScriptPlace): string {
  return place.kind === 'file' ? place.path : `${place.symbolName}, frame ${place.frame}`;
}
