import { describe, expect, it } from 'vitest';
import { newProject, validateProject, type Project, type Vector } from '../packages/document/src/index';
import { checkRetainedDrawing, retainedDrawingChecker, type RetainedDrawingCheck } from '../apps/editor/src/retained-drawing-check';

const box = (id: string, extra: Partial<Vector> = {}): Vector => ({
  id, kind: 'polygon', x: 0, y: 0, width: 3, height: 5, rotation: 0, fill: '#123456', stroke: '#000000', strokeWidth: 0,
  points: [], contours: [[{ x: 1, y: 2 }, { x: 2, y: 3 }, { x: 3, y: 1 }]], ...extra,
});

function twoKeys(): Project {
  const project = newProject('Test');
  project.duration = 12;
  project.layers[0].keys = [{ frame: 0, shapes: [box('a')] }, { frame: 6, shapes: [box('b')] }];
  return validateProject(project);
}

describe('checking a drawing edit from the project text', () => {
  it('accepts valid artwork and leaves the verdict to project validation', () => {
    const project = twoKeys(), layer = project.layers[0].id;
    expect(() => checkRetainedDrawing({ text: JSON.stringify(project), layer, key: 1, artwork: [box('b'), box('c')] })).not.toThrow();
  });

  it('rejects what validation rejects in the edited keyframe, with the same message', () => {
    const project = twoKeys(), layer = project.layers[0].id;
    const artwork = [box('b'), box('c', { fill: 'not a color' })];
    const whole = { ...project, layers: project.layers.map(row => ({ ...row, drawingMode: 'merge' as const,
      keys: row.keys.map((key, index) => index === 1 ? { ...key, shapes: artwork } : key) })) };
    let expected = '';
    try { validateProject(whole); } catch (error) { expected = (error as Error).message; }
    expect(expected).toMatch(/^Invalid project: /);
    expect(() => checkRetainedDrawing({ text: JSON.stringify(project), layer, key: 1, artwork })).toThrow(expected);
  });

  it('refuses a keyframe the project does not have', () => {
    const project = twoKeys(), text = JSON.stringify(project);
    expect(() => checkRetainedDrawing({ text, layer: 'missing', key: 0, artwork: [] })).toThrow('not in this project');
    expect(() => checkRetainedDrawing({ text, layer: project.layers[0].id, key: 5, artwork: [] })).toThrow('not in this project');
  });
});

describe('the background checker', () => {
  class FakeWorker {
    onmessage: ((event: { data: { id: number; failed?: string } }) => void) | null = null;
    onerror: ((event: { preventDefault(): void }) => void) | null = null;
    terminated = false;
    postMessage(message: { id: number; request: RetainedDrawingCheck }) {
      queueMicrotask(() => {
        let failed: string | undefined;
        try { checkRetainedDrawing(message.request); } catch (error) { failed = (error as Error).message; }
        this.onmessage?.({ data: { id: message.id, failed } });
      });
    }
    terminate() { this.terminated = true; }
  }
  const withWorkers = async (run: () => Promise<void>) => {
    const had = 'Worker' in globalThis, before = (globalThis as { Worker?: unknown }).Worker;
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    try { await run(); } finally {
      if (had) (globalThis as { Worker?: unknown }).Worker = before;
      else delete (globalThis as { Worker?: unknown }).Worker;
    }
  };

  it('answers each check with the validation message or nothing', () => withWorkers(async () => {
    const project = twoKeys(), text = JSON.stringify(project), layer = project.layers[0].id;
    let spawned = 0;
    const checks = retainedDrawingChecker(() => { spawned++; return new FakeWorker() as unknown as Worker; });
    const [good, bad] = await Promise.all([
      checks.check({ text, layer, key: 0, artwork: [box('a'), box('z')] }),
      checks.check({ text, layer, key: 0, artwork: [box('a'), box('y', { fill: 'not a color' })] }),
    ]);
    expect(good).toBeUndefined();
    expect(bad).toMatch(/^Invalid project: /);
    expect(spawned).toBe(1);
  }));

  it('rejects when the worker dies or cannot start, so the caller checks on its own thread', () => withWorkers(async () => {
    const project = twoKeys(), request = { text: JSON.stringify(project), layer: project.layers[0].id, key: 0, artwork: [box('a')] };
    let made: FakeWorker | undefined;
    const silent = retainedDrawingChecker(() => {
      made = new FakeWorker();
      made.postMessage = () => {};
      return made as unknown as Worker;
    });
    const pending = silent.check(request);
    made!.onerror!({ preventDefault() {} });
    await expect(pending).rejects.toThrow('No background check');
    expect(made!.terminated).toBe(true);
    await expect(silent.check(request)).rejects.toThrow('No background check');
    const none = retainedDrawingChecker(() => { throw Error('blocked'); });
    await expect(none.check(request)).rejects.toThrow('No background check');
  }));
});
