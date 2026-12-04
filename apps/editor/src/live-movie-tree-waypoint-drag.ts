import { validateLiveGraphicData } from '../../../packages/document/src/live-motion';
import {
  captureLiveMovieTreeWaypoints,
  prepareLiveMovieTreeWaypointPositions,
  type LiveMovieTreeWaypointOwner,
} from '../../../packages/animation/src/live-movie-tree-waypoints';
import {
  createLiveHandleDrag,
  type HandleDraft,
  type HandleDragOptions,
  type HandleDragState,
  type HandleKind,
  type HandleView,
} from './live-handle-drag';

export type LiveMovieTreeWaypointPick = Readonly<{
  layerId: string;
  spanId: string;
  shapeId: string;
  waypointIndex: number;
}>;
export type LiveMovieTreeWaypointDraft = HandleDraft<LiveMovieTreeWaypointOwner>;
export type LiveMovieTreeWaypointDragState = HandleDragState<
  LiveMovieTreeWaypointPick,
  LiveMovieTreeWaypointOwner
>;
export type LiveMovieTreeWaypointView = HandleView;

const kind: HandleKind<
  LiveMovieTreeWaypointOwner,
  ReturnType<typeof captureLiveMovieTreeWaypoints>
> = {
  lower: 'nested movie waypoint',
  pair: 'nested waypoint',
  publisher: 'Nested waypoint',
  ownerField: 'shapeId',
  capture: captureLiveMovieTreeWaypoints,
  prepare: prepareLiveMovieTreeWaypointPositions,
  slotField: 'waypointIndex',
  validSlot: (value) => Number.isSafeInteger(value) && (value as number) >= 0,
  validateInput: validateLiveGraphicData,
  validateView: validateLiveGraphicData,
  checkDraft: validateLiveGraphicData,
};

export function createLiveMovieTreeWaypointDrag(
  options: HandleDragOptions<LiveMovieTreeWaypointPick, LiveMovieTreeWaypointOwner>,
) {
  return createLiveHandleDrag(kind, options);
}
