import { assertProject, type Project, type Vector } from '../../../packages/document/src/index';

/** One keyframe's new artwork, and the project it would go into as JSON text. */
export type RetainedDrawingCheck = { text: string; layer: string; key: number; artwork: Vector[] };

/**
 * What the editor's validateRetainedDrawing checks, from the project's text: the project is
 * still valid with this artwork in that keyframe of a Merge Drawing layer. Throws what
 * project validation throws.
 */
export function checkRetainedDrawing({ text, layer, key, artwork }: RetainedDrawingCheck): void {
  const project = JSON.parse(text) as Project;
  const at = project.layers.findIndex(row => row.id === layer);
  if (at < 0 || !project.layers[at].keys[key]) throw Error('The edited keyframe is not in this project.');
  const layers = project.layers.map((row, index) => index !== at ? row : {
    ...row,
    drawingMode: 'merge' as const,
    keys: row.keys.map((frame, order) => order === key ? { ...frame, shapes: artwork } : frame),
  });
  assertProject({ ...project, layers });
}

/**
 * Runs checkRetainedDrawing in a background worker, so a tool's release does not validate the
 * whole project on the editor's thread. `check` resolves to the validation message, or
 * undefined when the project is valid. It rejects (or throws, when the artwork cannot be
 * posted) only when no worker could do the check: the caller then checks on its own thread.
 */
export function retainedDrawingChecker(spawn: () => Worker) {
  let worker: Worker | undefined, next = 0, unavailable = typeof Worker === 'undefined';
  const waiting = new Map<number, { resolve: (failed: string | undefined) => void; reject: (cause: Error) => void }>();
  const lost = () => {
    unavailable = true;
    for (const job of waiting.values()) job.reject(Error('No background check.'));
    waiting.clear();
    worker?.terminate();
    worker = undefined;
  };
  return {
    check(request: RetainedDrawingCheck): Promise<string | undefined> {
      if (unavailable) return Promise.reject(Error('No background check.'));
      if (!worker) {
        try { worker = spawn(); } catch { unavailable = true; return Promise.reject(Error('No background check.')); }
        worker.onmessage = (event: MessageEvent<{ id: number; failed?: string }>) => {
          const job = waiting.get(event.data.id);
          waiting.delete(event.data.id);
          job?.resolve(event.data.failed);
        };
        worker.onerror = event => { event.preventDefault(); lost(); };
      }
      const id = ++next;
      return new Promise((resolve, reject) => {
        worker!.postMessage({ id, request });
        waiting.set(id, { resolve, reject });
      });
    },
  };
}
