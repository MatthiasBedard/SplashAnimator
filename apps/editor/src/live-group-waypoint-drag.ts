import { validateLiveMotionData } from '../../../packages/document/src/live-motion';
import {
  captureLiveGroupWaypoints,
  prepareLiveGroupWaypointPositions,
  type LiveGroupWaypointOwner,
} from '../../../packages/animation/src/live-group-waypoints';
import {
  createLiveHandleDrag,
  type HandleDraft,
  type HandleDragOptions,
  type HandleDragState,
  type HandleKind,
  type HandleView,
} from './live-handle-drag';

export type LiveGroupWaypointPick = Readonly<{
  layerId: string;
  spanId: string;
  groupId: string;
  waypointIndex: number;
}>;
export type LiveGroupWaypointDraft = HandleDraft<LiveGroupWaypointOwner>;
export type LiveGroupWaypointDragState = HandleDragState<
  LiveGroupWaypointPick,
  LiveGroupWaypointOwner
>;
export type LiveGroupWaypointView = HandleView;

const kind: HandleKind<LiveGroupWaypointOwner, ReturnType<typeof captureLiveGroupWaypoints>> = {
  lower: 'live group waypoint',
  pair: 'group waypoint',
  publisher: 'Group waypoint',
  ownerField: 'groupId',
  capture: captureLiveGroupWaypoints,
  prepare: prepareLiveGroupWaypointPositions,
  slotField: 'waypointIndex',
  validSlot: (value) => Number.isSafeInteger(value) && (value as number) >= 0,
  validateInput: validateLiveMotionData,
  validateView: validateLiveMotionData,
};

export function createLiveGroupWaypointDrag(
  options: HandleDragOptions<LiveGroupWaypointPick, LiveGroupWaypointOwner>,
) {
  return createLiveHandleDrag(kind, options);
}
