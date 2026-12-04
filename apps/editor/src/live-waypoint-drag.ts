import { validateLiveMotionData } from '../../../packages/document/src/live-motion';
import {
  captureLiveWaypoints,
  prepareLiveWaypointPositions,
  type LiveWaypointOwner,
} from '../../../packages/animation/src/live-waypoints';
import {
  createLiveHandleDrag,
  type HandleDraft,
  type HandleDragOptions,
  type HandleDragState,
  type HandleKind,
  type HandleView,
} from './live-handle-drag';

export type LiveWaypointPick = Readonly<{
  layerId: string;
  spanId: string;
  shapeId: string;
  waypointIndex: number;
}>;
export type LiveWaypointDraft = HandleDraft<LiveWaypointOwner>;
export type LiveWaypointDragState = HandleDragState<LiveWaypointPick, LiveWaypointOwner>;
export type LiveWaypointView = HandleView;

const kind: HandleKind<LiveWaypointOwner, ReturnType<typeof captureLiveWaypoints>> = {
  lower: 'live waypoint',
  pair: 'waypoint',
  publisher: 'Waypoint',
  ownerField: 'shapeId',
  capture: captureLiveWaypoints,
  prepare: prepareLiveWaypointPositions,
  slotField: 'waypointIndex',
  validSlot: (value) => Number.isSafeInteger(value) && (value as number) >= 0,
  validateInput: validateLiveMotionData,
  validateView: validateLiveMotionData,
};

export function createLiveWaypointDrag(
  options: HandleDragOptions<LiveWaypointPick, LiveWaypointOwner>,
) {
  return createLiveHandleDrag(kind, options);
}
