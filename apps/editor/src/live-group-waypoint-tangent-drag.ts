import {
  captureLiveGroupWaypointTangents,
  prepareLiveGroupWaypointTangentPositions,
  prepareLiveGroupWaypointTangentPairs,
  type LiveGroupWaypointTangentOwner,
} from '../../../packages/animation/src/live-group-waypoint-tangents';
import {
  createTangentDrag,
  type TangentDraft,
  type TangentDragOptions,
  type TangentDragState,
  type TangentKind,
  type TangentView,
} from './live-tangent-drag';

export type LiveGroupWaypointTangentPick = Readonly<{
  layerId: string;
  spanId: string;
  groupId: string;
  waypointIndex: number;
  role: 'incoming' | 'outgoing';
}>;
export type LiveGroupWaypointTangentDraft = TangentDraft<LiveGroupWaypointTangentOwner>;
export type LiveGroupWaypointTangentDragState = TangentDragState<
  LiveGroupWaypointTangentPick,
  LiveGroupWaypointTangentOwner
>;
export type LiveGroupWaypointTangentView = TangentView;

const kind: TangentKind<
  LiveGroupWaypointTangentOwner,
  ReturnType<typeof captureLiveGroupWaypointTangents>
> = {
  lower: 'group waypoint handle',
  ownerField: 'groupId',
  capture: captureLiveGroupWaypointTangents,
  preparePositions: prepareLiveGroupWaypointTangentPositions,
  preparePairs: prepareLiveGroupWaypointTangentPairs,
  couplingIsInput: true,
  text: {
    alignedField:
      'Aligned group waypoint handle authoring requires an original publisher data field.',
    pair: 'Choose an explicit group handle authoring policy pair.',
    alignedPair: 'Choose an explicit aligned group handle authoring policy pair.',
    couplingPair: 'Choose an explicit group handle coupling/revision pair.',
    publisher: 'Group waypoint handle authoring requires its original publisher.',
    alignedPublisher: 'Aligned group waypoint handle authoring requires its original publisher.',
  },
};

/** Original complete-group handle drafts. Omitted coupling retains independent behavior.
 * Dedicated independent publication requires its own captured policy and publisher;
 * aligned drafts require their separate original publisher and policy. */
export function createLiveGroupWaypointTangentDrag(
  options: TangentDragOptions<LiveGroupWaypointTangentPick, LiveGroupWaypointTangentOwner>,
) {
  return createTangentDrag(kind, options);
}
