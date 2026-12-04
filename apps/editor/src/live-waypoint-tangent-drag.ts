import {
  captureLiveWaypointTangents,
  prepareLiveWaypointTangentPositions,
  prepareLiveWaypointTangentPairs,
  type LiveWaypointTangentOwner,
} from '../../../packages/animation/src/live-waypoint-tangents';
import {
  createTangentDrag,
  type TangentDraft,
  type TangentDragOptions,
  type TangentDragState,
  type TangentKind,
  type TangentView,
} from './live-tangent-drag';

export type LiveWaypointTangentPick = Readonly<{
  layerId: string;
  spanId: string;
  shapeId: string;
  waypointIndex: number;
  role: 'incoming' | 'outgoing';
}>;
export type LiveWaypointTangentDraft = TangentDraft<LiveWaypointTangentOwner>;
export type LiveWaypointTangentDragState = TangentDragState<
  LiveWaypointTangentPick,
  LiveWaypointTangentOwner
>;
export type LiveWaypointTangentView = TangentView;

const kind: TangentKind<
  LiveWaypointTangentOwner,
  ReturnType<typeof captureLiveWaypointTangents>
> = {
  lower: 'waypoint handle',
  ownerField: 'shapeId',
  capture: captureLiveWaypointTangents,
  preparePositions: prepareLiveWaypointTangentPositions,
  preparePairs: prepareLiveWaypointTangentPairs,
  text: {
    alignedField: 'Aligned waypoint authoring requires an original publisher data field.',
    pair: 'Choose an explicit waypoint handle authoring policy pair.',
    alignedPair: 'Choose an explicit aligned waypoint authoring policy pair.',
    couplingPair: 'Choose an explicit waypoint handle coupling/revision pair.',
    publisher: 'Waypoint handle authoring requires an original publisher.',
    alignedPublisher: 'Aligned waypoint authoring requires its original aligned publisher.',
  },
};

/** Private original explicit root/stored-slot/role capture and coalesced history-free scratch preparation.
 * Each coupling mode requires its own explicit authoring policy and original publisher. */
export function createLiveWaypointTangentDrag(
  options: TangentDragOptions<LiveWaypointTangentPick, LiveWaypointTangentOwner>,
) {
  return createTangentDrag(kind, options);
}
