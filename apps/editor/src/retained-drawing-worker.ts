import { checkRetainedDrawing, type RetainedDrawingCheck } from './retained-drawing-check';

// Project validation after a drawing edit, off the editor's thread: see retained-drawing-check.ts.
self.onmessage = (event: MessageEvent<{ id: number; request: RetainedDrawingCheck }>) => {
  const { id, request } = event.data;
  let failed: string | undefined;
  try {
    checkRetainedDrawing(request);
  } catch (error) {
    failed = error instanceof Error ? error.message : String(error);
  }
  self.postMessage({ id, failed });
};
