import { expect, it } from 'vitest';
import { newProject, validateProject, type SymbolDefinition, type Vector } from '../packages/document/src';
import { MAX_LAYER_FOLDERS, MAX_SYMBOLS, MAX_TIMELINE_LAYERS } from '../packages/document/src/limits';
import { MAX_BITMAP_SIDE } from '../packages/document/src/bitmap-limits';
import { convertToSymbol } from '../packages/geometry/src/symbols';
import { bitmapDimensions, fittedBitmapSize, setBitmapImportLimits } from '../apps/editor/src/bitmap';

const art = (id: string): Vector => ({ id, kind: 'rectangle', x: 0, y: 0, width: 10, height: 10, rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] });
const symbols = (count: number): SymbolDefinition[] =>
  Array.from({ length: count }, (_, i) => ({ id: 's' + i, name: 'Symbol ' + i, width: 10, height: 10, shapes: [art('a' + i)] }));
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

it('holds a library of 16,000 symbols and stops at the limit', () => {
  expect(MAX_SYMBOLS).toBe(16000);
  const p = newProject();
  p.symbols = symbols(MAX_SYMBOLS);
  expect(() => validateProject(p)).not.toThrow();
  p.layers[0].keys[0].shapes = [art('new')];
  expect(() => convertToSymbol(p, p.layers[0].id, 0, ['new'], 'One more')).toThrow('library limit is 16,000');
  p.symbols = symbols(MAX_SYMBOLS + 1);
  expect(() => validateProject(p)).toThrow(/symbol library/);
  p.symbols = symbols(129);
  expect(convertToSymbol(p, p.layers[0].id, 0, ['new'], 'One more').kind).toBe('symbol');
  expect(p.symbols).toHaveLength(130);
});

it('checks the project images once, however many symbols share them', () => {
  const reads = (count: number) => {
    const p = newProject();
    p.symbols = symbols(count);
    let read = 0;
    const bitmap = { name: 'pixel', width: 1, height: 1, dataUrl: PNG };
    const asset = { id: 'pixel', path: 'assets/bitmaps/pixel.png' };
    Object.defineProperty(asset, 'bitmap', { enumerable: true, get() { read++; return bitmap; } });
    p.assets = [asset as never];
    validateProject(p);
    return read;
  };
  // Each symbol still looks up which assets are sounds, but only the project reads the image itself.
  expect(reads(200) - reads(100)).toBeLessThanOrEqual(100 * (reads(2) - reads(1)));
  expect(reads(2) - reads(1)).toBeLessThanOrEqual(2);
});

it('gives a symbol timeline as many layers and folders as a scene', () => {
  const layers = (count: number) => Array.from({ length: count }, (_, i) => ({ id: 'l' + i, name: 'Layer ' + i, visible: true, locked: false, keys: [{ frame: 0, shapes: [] }] }));
  const p = newProject();
  const symbol = { ...symbols(1)[0], timeline: { duration: 2, keys: [], layers: layers(MAX_TIMELINE_LAYERS - 1) } };
  p.symbols = [symbol as never];
  expect(() => validateProject(p)).not.toThrow();
  symbol.timeline.layers = layers(MAX_TIMELINE_LAYERS);
  expect(() => validateProject(p)).toThrow(/symbol layers/);
  p.symbols = [];
  p.folders = Array.from({ length: MAX_LAYER_FOLDERS }, (_, i) => ({ id: 'f' + i, name: 'Folder ' + i }));
  expect(() => validateProject(p)).not.toThrow();
  p.folders.push({ id: 'extra', name: 'Extra' });
  expect(() => validateProject(p)).toThrow(/layer folders/);
});

it('stores images up to 8192 pixels on a side within 16 megapixels', () => {
  expect(MAX_BITMAP_SIDE).toBe(8192);
  const p = newProject();
  const image = (width: number, height: number) => [{ id: 'wide', path: 'assets/bitmaps/wide.png', bitmap: { name: 'wide', width, height } }];
  p.assets = image(8192, 1024) as never;
  expect(() => validateProject(p)).not.toThrow();
  p.assets = image(1953, 8192) as never;
  expect(() => validateProject(p)).not.toThrow();
  for (const [width, height] of [[8193, 1024], [1024, 8193], [8192, 4096]]) {
    p.assets = image(width, height) as never;
    expect(() => validateProject(p)).toThrow(/bitmap dimensions/);
  }
  // The import preference decides how far larger pictures are scaled down, up to the new limit.
  try {
    setBitmapImportLimits(8192, 64);
    expect(fittedBitmapSize(8000, 1500)).toEqual({ width: 8000, height: 1500 });
    expect(fittedBitmapSize(16384, 1024)).toEqual({ width: 8192, height: 512 });
    expect(fittedBitmapSize(8192, 8192)).toEqual({ width: 4000, height: 4000 });
    setBitmapImportLimits(99999, 64);
    expect(fittedBitmapSize(16384, 1024)).toEqual({ width: 8192, height: 512 });
  } finally {
    setBitmapImportLimits(4096, 64);
  }
  expect(fittedBitmapSize(8000, 2000)).toEqual({ width: 4096, height: 1024 });
  const header = new Uint8Array(33);
  header.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  new DataView(header.buffer).setUint32(16, 8193);
  new DataView(header.buffer).setUint32(20, 16);
  expect(() => bitmapDimensions(header)).toThrow('8192 pixels per side');
  new DataView(header.buffer).setUint32(16, 8192);
  expect(bitmapDimensions(header)).toEqual({ width: 8192, height: 16 });
});
