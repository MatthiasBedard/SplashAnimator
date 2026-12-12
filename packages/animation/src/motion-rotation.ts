import { rotationDelta, validateMotionRotation, type MotionRotation } from '../../document/src/motion-rotation';
export { validateMotionRotation, type MotionRotation } from '../../document/src/motion-rotation';

/** Positive rotation is clockwise in document coordinates (y points down). */
export function motionRotationDelta(from: number, to: number, rotation: MotionRotation): number {
  validateMotionRotation(rotation);
  return rotationDelta(from, to, rotation);
}
