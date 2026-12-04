import {
  validateLiveGraphicData,
  validateLiveMotionData,
} from '../../../packages/document/src/live-motion';
import {
  captureLiveGroupCubicControls,
  prepareLiveGroupCubicControlPositions,
  type LiveGroupCubicControlOwner,
} from '../../../packages/animation/src/live-group-cubic-controls';
import {
  captureLiveIndependentGroupCubicControls,
  prepareLiveIndependentGroupCubicControlPositions,
} from '../../../packages/animation/src/live-independent-group-cubic-controls';
import type { LiveCubicRole } from '../../../packages/animation/src/live-cubic-controls';
import {
  createLiveHandleDrag,
  type HandleDraft,
  type HandleDragOptions,
  type HandleDragState,
  type HandleKind,
  type HandleView,
} from './live-handle-drag';
import { validCubicRole } from './live-cubic-drag';

export type LiveGroupCubicPick = Readonly<{
  layerId: string;
  spanId: string;
  groupId: string;
  role: LiveCubicRole;
}>;
export type LiveGroupCubicDraft = HandleDraft<LiveGroupCubicControlOwner>;
/** Omitted authoring pair retains exact history-free legacy release. */
export interface LiveGroupCubicDragState extends HandleDragState<
  LiveGroupCubicPick,
  LiveGroupCubicControlOwner
> {
  /** Dedicated independent release policy; shared preferences never authorize it. */
  independentAuthoring?: boolean;
  independentAuthoringPolicy?: number;
}
export type LiveGroupCubicView = HandleView;
type DragOptions = HandleDragOptions<LiveGroupCubicPick, LiveGroupCubicControlOwner> & {
  state(): LiveGroupCubicDragState;
};
type Scope = ReturnType<typeof captureLiveGroupCubicControls>;

const shared: HandleKind<LiveGroupCubicControlOwner, Scope> = {
  lower: 'live group curve',
  pair: 'group',
  publisher: 'Group curve',
  ownerField: 'groupId',
  slotField: 'role',
  validSlot: validCubicRole,
  capture: captureLiveGroupCubicControls,
  prepare: prepareLiveGroupCubicControlPositions,
  validateInput: validateLiveMotionData,
  validateView: validateLiveMotionData,
  layoutOnRestore: true,
};
const independentDraft: HandleKind<LiveGroupCubicControlOwner, Scope> = {
  ...shared,
  capture: captureLiveIndependentGroupCubicControls as unknown as typeof shared.capture,
  prepare: prepareLiveIndependentGroupCubicControlPositions as unknown as typeof shared.prepare,
  validateInput: validateLiveGraphicData,
  checkAuthoring(authoring) {
    if (authoring !== false) throw Error('Independent group curve release is draft-only.');
  },
  cancelReports: true,
};
const independentRelease: HandleKind<LiveGroupCubicControlOwner, Scope> = {
  ...independentDraft,
  authoringKeys: ['independentAuthoring', 'independentAuthoringPolicy'],
  checkAuthoring: undefined,
};

/** Native capture and coalesced scratch preparation. Explicit release authoring
 * requires its separately captured policy and an original synchronous publisher
 * that freshly resolves, prepares and admits one complete group recipe edit.
 * A group control edits shared offsets for the whole span, including loose roots;
 * it is not an independently authored subgroup trajectory. */
export function createLiveGroupCubicDrag(options: DragOptions) {
  return createLiveHandleDrag(shared, options);
}

/** Independent bank controls use their own private ownership/preparation.
 * This draft-only entry cannot inherit shared release authoring. */
export function createLiveIndependentGroupCubicDrag(options: Omit<DragOptions, 'publish'>) {
  return createLiveHandleDrag(independentDraft, options);
}

/** Explicit independent authoring uses its own policy pair. Omission is draft-only. */
export function createLiveIndependentGroupCubicAuthoringDrag(
  options: DragOptions & { publish: NonNullable<DragOptions['publish']> },
) {
  return createLiveHandleDrag(independentRelease, options);
}
