import { validateLiveGraphicData } from '../../../packages/document/src/live-motion';
import {
  captureLiveMovieTreeCubicControls,
  prepareLiveMovieTreeCubicControlPositions,
  type LiveMovieTreeCubicControlOwner,
  type LiveMovieTreeCubicRole,
} from '../../../packages/animation/src/live-movie-tree-cubic-controls';
import {
  createLiveHandleDrag,
  type HandleDraft,
  type HandleDragOptions,
  type HandleDragState,
  type HandleKind,
  type HandleView,
} from './live-handle-drag';
import { validCubicRole } from './live-cubic-drag';

export type LiveMovieTreeCubicPick = Readonly<{
  layerId: string;
  spanId: string;
  shapeId: string;
  role: LiveMovieTreeCubicRole;
}>;
export type LiveMovieTreeCubicDraft = HandleDraft<LiveMovieTreeCubicControlOwner>;
/** Omitted authoring pair retains exact draft-only legacy behavior. */
export type LiveMovieTreeCubicDragState = HandleDragState<
  LiveMovieTreeCubicPick,
  LiveMovieTreeCubicControlOwner
>;
export type LiveMovieTreeCubicView = HandleView;

const kind: HandleKind<
  LiveMovieTreeCubicControlOwner,
  ReturnType<typeof captureLiveMovieTreeCubicControls>
> = {
  lower: 'nested movie curve',
  pair: 'nested',
  publisher: 'Nested movie curve',
  ownerField: 'shapeId',
  slotField: 'role',
  validSlot: validCubicRole,
  capture: captureLiveMovieTreeCubicControls,
  prepare: prepareLiveMovieTreeCubicControlPositions,
  validateInput: validateLiveGraphicData,
  validateView: validateLiveGraphicData,
  layoutOnRestore: true,
  checkDraft: validateLiveGraphicData,
};

/** Native capture and coalesced scratch preparation. Explicit author-on-release
 * uses a separately captured policy and synchronous original publisher; that
 * publisher must freshly resolve/prepare and admit one complete document edit. */
export function createLiveMovieTreeCubicDrag(
  options: HandleDragOptions<LiveMovieTreeCubicPick, LiveMovieTreeCubicControlOwner>,
) {
  return createLiveHandleDrag(kind, options);
}
