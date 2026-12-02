import { expect, test } from 'vitest';
import type { Gradient } from '../packages/document/src';
import {
  dragGradientHandle, frameGradient, gradientFrame, gradientHandles, gradientPoint,
} from '../packages/geometry/src/gradient';

const linear: Gradient = {
  kind: 'linear', from: { x: 0, y: 10 }, to: { x: 20, y: 10 },
  stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }],
};
const radial: Gradient = { ...linear, kind: 'radial', from: { x: 10, y: 10 }, to: { x: 20, y: 10 } };
const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
};

test('a frame round-trips through the gradient model and drops an identity basis', () => {
  const skewed = { ...radial, transform: [1, 0.2, 0.5, 2] as [number, number, number, number] };
  const frame = gradientFrame(skewed);
  const rebuilt = gradientFrame(frameGradient(skewed, frame));
  close(rebuilt.origin, frame.origin);
  close(rebuilt.axis, frame.axis);
  close(rebuilt.normal, frame.normal);
  expect(frameGradient(linear, gradientFrame(linear)).transform).toBeUndefined();
});

test('linear handles move, widen and rotate about the gradient center', () => {
  const handles = gradientHandles(linear);
  close(handles.center, { x: 10, y: 10 });
  close(handles.width, { x: 20, y: 10 });
  close(handles.rotate, { x: 20, y: 0 });
  const moved = dragGradientHandle(linear, 'center', handles.center, { x: 15, y: 12 });
  close(moved.from, { x: 5, y: 12 });
  close(moved.to, { x: 25, y: 12 });
  const wider = dragGradientHandle(linear, 'width', handles.width, { x: 30, y: 14 });
  close(wider.from, { x: -10, y: 10 });
  close(wider.to, { x: 30, y: 10 });
  // A quarter turn clockwise on screen: the corner handle moves from up-right to down-right.
  const turned = dragGradientHandle(linear, 'rotate', handles.rotate, { x: 20, y: 20 });
  close(turned.from, { x: 10, y: 0 });
  close(turned.to, { x: 10, y: 20 });
  expect(turned.transform).toBeUndefined();
  // Shift snaps the axis to 45° steps.
  const snapped = dragGradientHandle(linear, 'rotate', handles.rotate, { x: 24, y: 12 }, true);
  const angle = Math.atan2(snapped.to.y - snapped.from.y, snapped.to.x - snapped.from.x) * 180 / Math.PI;
  expect(Math.round(angle)).toBe(45);
});

test('radial handles set the focal point, ellipse width, size and rotation', () => {
  const handles = gradientHandles(radial);
  close(handles.focal!, { x: 10, y: 10 });
  close(handles.size!, { x: 10 + 10 * Math.SQRT1_2, y: 10 + 10 * Math.SQRT1_2 });
  expect(dragGradientHandle(radial, 'focal', handles.focal!, { x: 15, y: 30 }).focal).toBe(0.5);
  expect(dragGradientHandle(radial, 'focal', handles.focal!, { x: 99, y: 10 }).focal).toBe(0.99);
  expect(dragGradientHandle(radial, 'focal', handles.focal!, { x: 10, y: 10 }).focal).toBeUndefined();
  // Width stretches only the gradient axis: the circle becomes an ellipse.
  const wide = dragGradientHandle(radial, 'width', handles.width, { x: 30, y: 10 });
  close(gradientPoint(wide, wide.to), { x: 30, y: 10 });
  const frame = gradientFrame(wide);
  close(frame.normal, { x: 0, y: 10 });
  const bigger = gradientFrame(dragGradientHandle(radial, 'size', handles.size!, { x: 10 + 20 * Math.SQRT1_2, y: 10 + 20 * Math.SQRT1_2 }));
  close(bigger.axis, { x: 20, y: 0 });
  close(bigger.normal, { x: 0, y: 20 });
  const turned = gradientFrame(dragGradientHandle(radial, 'rotate', handles.rotate, { x: 0, y: 10 }));
  close(turned.axis, { x: 0, y: 10 });
  close(turned.origin, { x: 10, y: 10 });
});

test('handles cannot collapse the gradient', () => {
  const handles = gradientHandles(linear);
  const collapsed = dragGradientHandle(linear, 'width', handles.width, { x: -50, y: 10 });
  expect(Math.hypot(collapsed.to.x - collapsed.from.x, collapsed.to.y - collapsed.from.y)).toBeGreaterThan(0.4);
});

test('Lock Fill places one stage-wide gradient in each object’s local space', async () => {
  const { lockedGradient } = await import('../apps/editor/src/gradient-style');
  const { worldPoint } = await import('../packages/geometry/src');
  const a = { x: 100, y: 50, rotation: 0 }, b = { x: 300, y: 80, rotation: 30, transform: [2, 0, 0, 1] as [number, number, number, number] };
  for (const target of [a, b]) {
    const local = lockedGradient(linear, 400, 200, target);
    const shape = { ...target, id: 's', kind: 'rectangle' as const, width: 1, height: 1, fill: '#000000', stroke: '#000000', strokeWidth: 0, points: [] };
    // The ramp's ends land on the stage edges for every object.
    close(worldPoint(shape, local.from), { x: 0, y: 100 });
    close(worldPoint(shape, gradientPoint(local, local.to)), { x: 400, y: 100 });
  }
});
