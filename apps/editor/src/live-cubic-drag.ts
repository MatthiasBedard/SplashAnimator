import { validateLiveMotionData } from '../../../packages/document/src/live-motion';
import {
  captureLiveCubicControls,
  prepareLiveCubicControlPositions,
  type LiveCubicControlOwner,
  type LiveCubicRole,
} from '../../../packages/animation/src/live-cubic-controls';
import {
  createLiveHandleDrag,
  type HandleDraft,
  type HandleDragOptions,
  type HandleDragState,
  type HandleKind,
  type HandleView,
} from './live-handle-drag';

export type LiveCubicPick = Readonly<{
  layerId: string;
  spanId: string;
  shapeId: string;
  role: LiveCubicRole;
}>;
export type LiveCubicDraft = HandleDraft<LiveCubicControlOwner>;
/** Omitted authoring pair retains exact history-free legacy release. */
export type LiveCubicDragState = HandleDragState<LiveCubicPick, LiveCubicControlOwner>;
export type LiveCubicView = HandleView;

export const validCubicRole = (value: unknown) => value === 'start' || value === 'end';

const kind: HandleKind<LiveCubicControlOwner, ReturnType<typeof captureLiveCubicControls>> = {
  lower: 'live curve',
  pair: 'root',
  publisher: 'Root curve',
  ownerField: 'shapeId',
  slotField: 'role',
  validSlot: validCubicRole,
  capture: captureLiveCubicControls,
  prepare: prepareLiveCubicControlPositions,
  validateInput: validateLiveMotionData,
  validateView: validateLiveMotionData,
  layoutOnRestore: true,
};

/** Native capture and coalesced scratch preparation. Explicit release authoring
 * requires its separately captured policy and an original synchronous publisher
 * that freshly resolves, prepares and admits one complete root recipe edit. */
export function createLiveCubicDrag(
  options: HandleDragOptions<LiveCubicPick, LiveCubicControlOwner>,
) {
  return createLiveHandleDrag(kind, options);
}
