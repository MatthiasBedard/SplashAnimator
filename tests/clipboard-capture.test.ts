import { describe, expect, it, vi } from 'vitest';
import {
  canCopyPicture, captureFromDrag, captureHandles, capturePixels, copyCanvasPicture, fitCapture, moveCapture,
  resizeCapture,
} from '../apps/editor/src/clipboard-capture';
import { editorPreferenceDefaults, normalizeEditorPreferences } from '../apps/editor/src/editor-preferences';

const view = { width: 400, height: 300 };

describe('Clipboard tool area', () => {
  it('draws from the press to the pointer in any direction and stays inside the drawing area', () => {
    expect(captureFromDrag({ x: 50, y: 40 }, { x: 150, y: 100 }, view)).toEqual({ x: 50, y: 40, width: 100, height: 60 });
    expect(captureFromDrag({ x: 150, y: 100 }, { x: 50, y: 40 }, view)).toEqual({ x: 50, y: 40, width: 100, height: 60 });
    expect(captureFromDrag({ x: 350, y: 250 }, { x: 900, y: -80 }, view)).toEqual({ x: 350, y: 0, width: 50, height: 250 });
  });

  it('moves without changing size and stops at the edges', () => {
    const rect = { x: 50, y: 40, width: 100, height: 60 };
    expect(moveCapture(rect, 20, -10, view)).toEqual({ x: 70, y: 30, width: 100, height: 60 });
    expect(moveCapture(rect, 1000, 1000, view)).toEqual({ x: 300, y: 240, width: 100, height: 60 });
    expect(moveCapture(rect, -1000, -1000, view)).toEqual({ x: 0, y: 0, width: 100, height: 60 });
  });

  it('resizes from every handle while the opposite side stays', () => {
    const rect = { x: 100, y: 100, width: 100, height: 80 };
    for (const handle of captureHandles) {
      const next = resizeCapture(rect, handle, 10, 10, view);
      expect(next.x).toBe(handle.x < 0 ? 110 : 100);
      expect(next.x + next.width).toBe(handle.x > 0 ? 210 : 200);
      expect(next.y).toBe(handle.y < 0 ? 110 : 100);
      expect(next.y + next.height).toBe(handle.y > 0 ? 190 : 180);
    }
  });

  it('never resizes below the minimum size or outside the drawing area', () => {
    const rect = { x: 100, y: 100, width: 100, height: 80 };
    expect(resizeCapture(rect, { x: -1, y: -1 }, 500, 500, view)).toEqual({ x: 192, y: 172, width: 8, height: 8 });
    expect(resizeCapture(rect, { x: 1, y: 1 }, -500, -500, view)).toEqual({ x: 100, y: 100, width: 8, height: 8 });
    expect(resizeCapture(rect, { x: 1, y: 1 }, 500, 500, view)).toEqual({ x: 100, y: 100, width: 300, height: 200 });
    expect(resizeCapture(rect, { x: -1, y: -1 }, -500, -500, view)).toEqual({ x: 0, y: 0, width: 200, height: 180 });
  });

  it('fits an area into a drawing area that became smaller', () => {
    expect(fitCapture({ x: 300, y: 200, width: 100, height: 100 }, { width: 350, height: 250 }))
      .toEqual({ x: 250, y: 150, width: 100, height: 100 });
    expect(fitCapture({ x: 10, y: 10, width: 380, height: 280 }, { width: 200, height: 100 }))
      .toEqual({ x: 0, y: 0, width: 200, height: 100 });
  });

  it('covers whole device pixels', () => {
    expect(capturePixels({ x: 10, y: 20, width: 100, height: 50 }, view, 1)).toEqual({ left: 10, top: 20, width: 100, height: 50 });
    expect(capturePixels({ x: 10.2, y: 20.4, width: 100.5, height: 50 }, view, 1.5)).toEqual({ left: 15, top: 31, width: 151, height: 75 });
    expect(capturePixels({ x: 10, y: 20, width: 0.2, height: 50 }, view, 1)).toBeUndefined();
  });
});

describe('Clipboard tool copy', () => {
  it('needs a clipboard that takes pictures', () => {
    vi.stubGlobal('ClipboardItem', class {});
    try {
      expect(canCopyPicture(undefined)).toBe(false);
      expect(canCopyPicture({} as Clipboard)).toBe(false);
      expect(canCopyPicture({ write: async () => {} })).toBe(true);
    } finally { vi.unstubAllGlobals(); }
    expect(canCopyPicture({ write: async () => {} })).toBe(false);
  });

  it('hands the clipboard one PNG, inside the call', async () => {
    const items: Record<string, Promise<Blob>>[] = [];
    vi.stubGlobal('ClipboardItem', class { constructor(public data: Record<string, Promise<Blob>>) { items.push(data); } });
    try {
      const blob = new Blob(['png'], { type: 'image/png' });
      const canvas = { toBlob: (done: (blob: Blob | null) => void, type: string) => { expect(type).toBe('image/png'); done(blob); } };
      const write = vi.fn(async () => {});
      const copy = copyCanvasPicture({ write }, canvas as unknown as HTMLCanvasElement);
      expect(write).toHaveBeenCalledTimes(1); // Before anything is awaited: the press still counts.
      await copy;
      expect(Object.keys(items[0])).toEqual(['image/png']);
      expect(await items[0]['image/png']).toBe(blob);
    } finally { vi.unstubAllGlobals(); }
  });

  it('reports a picture that could not be encoded or a refused write', async () => {
    vi.stubGlobal('ClipboardItem', class { constructor(public data: unknown) {} });
    try {
      const empty = { toBlob: (done: (blob: Blob | null) => void) => done(null) } as unknown as HTMLCanvasElement;
      await expect(copyCanvasPicture({ write: async () => {} }, empty)).rejects.toThrow('could not be encoded');
      const fine = { toBlob: (done: (blob: Blob | null) => void) => done(new Blob(['x'])) } as unknown as HTMLCanvasElement;
      await expect(copyCanvasPicture({ write: async () => { throw Error('Write permission denied.'); } }, fine))
        .rejects.toThrow('Write permission denied.');
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('Clipboard tool preference', () => {
  it('shows the tool unless it was turned off', () => {
    expect(editorPreferenceDefaults.clipboardTool).toBe(true);
    expect(normalizeEditorPreferences({}).clipboardTool).toBe(true);
    expect(normalizeEditorPreferences({ clipboardTool: false }).clipboardTool).toBe(false);
    expect(normalizeEditorPreferences({ clipboardTool: 'no' }).clipboardTool).toBe(true);
  });
});
