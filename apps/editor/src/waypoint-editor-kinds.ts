import { keyAt, type Point, type Project } from '../../../packages/document/src';
import { expandSymbols } from '../../../packages/geometry/src/symbols';
import type { LiveAuthoringSource } from '../../../packages/animation/src/live-motion-owner';
import {
  captureLiveWaypoints,
  prepareLiveWaypointPositions,
} from '../../../packages/animation/src/live-waypoints';
import {
  captureLiveGroupWaypoints,
  prepareLiveGroupWaypointPositions,
} from '../../../packages/animation/src/live-group-waypoints';
import {
  captureLiveMovieTreeWaypoints,
  prepareLiveMovieTreeWaypointPositions,
} from '../../../packages/animation/src/live-movie-tree-waypoints';
import { createLiveWaypointDrag, type LiveWaypointPick } from './live-waypoint-drag';
import {
  createLiveGroupWaypointDrag,
  type LiveGroupWaypointPick,
} from './live-group-waypoint-drag';
import {
  createLiveMovieTreeWaypointDrag,
  type LiveMovieTreeWaypointPick,
} from './live-movie-tree-waypoint-drag';
import type { HandleDragOptions } from './live-handle-drag';

/** What differs between the root, complete-group and nested-movie waypoint
 * editors. The shared panel is WaypointEditor.svelte. */

export type EditorPick = Readonly<{ layerId: string; spanId: string; waypointIndex: number }>;
export type EditorOwner = {
  readonly layerId: string;
  readonly spanId: string;
  readonly waypointIndex: number;
  readonly point: Readonly<Point>;
  readonly shapeIds: readonly string[];
};
export interface EditorScope<Owner> {
  readonly choices: readonly (Readonly<{
    layerId: string;
    spanId: string;
    waypointCount: number;
  }> &
    object)[];
  resolve(layerId: string, spanId: string, id: string, waypointIndex: number): Owner;
  assertCurrent(): void;
  dispose(): void;
}
type Front = { layerId: string; shapeId: string } | undefined | null;
export interface WaypointEditorKind<Pick, Owner, Scope> {
  /** Lower-case panel noun, such as 'live group waypoint'. */
  noun: string;
  /** Draft button noun: 'Use {draft} draft target'. */
  draft: string;
  ownerField: 'shapeId' | 'groupId';
  /** Visible label and aria suffix of the owner select. */
  ownerLabel: string;
  ownerAria: string;
  empty: string;
  help: string;
  capture(readSource: () => LiveAuthoringSource): Scope;
  prepare(
    requests: { owner: Owner; target: Readonly<Point> }[],
    options: { validate: () => void },
  ): Project;
  createDrag(options: HandleDragOptions<Pick, Owner>): {
    down(e: PointerEvent): boolean;
    move(e: PointerEvent): boolean;
    up(e: PointerEvent): boolean;
    cancel(): void;
    changed(): void;
    dispose(): void;
  };
  /** Replaces the default foreground test (owner's own root artwork in front). */
  foreground?(
    owner: Owner,
    front: Front,
    source: { snapshot: Project; at: number; validate(): void },
  ): boolean;
}

const sharedHelp = (draft: string, dragging: string, lines: string) =>
  `Edits one existing waypoint in the shared path for every root in this tween. Preview is unapplied. ${dragging} creates a draft; Use ${draft} draft target copies its coordinates to the numeric fields. ${lines}`;

export const rootWaypointEditor = {
  noun: 'live waypoint',
  draft: 'waypoint',
  ownerField: 'shapeId',
  ownerLabel: 'Original artwork',
  ownerAria: 'root',
  empty: 'No original waypoints on visible unlocked root tracks at this frame.',
  help: sharedHelp(
    'waypoint',
    'Dragging normally',
    'Commit records one edit. Author on release is a separate opt-in.',
  ),
  capture: captureLiveWaypoints,
  prepare: prepareLiveWaypointPositions,
  createDrag: createLiveWaypointDrag,
} satisfies WaypointEditorKind<
  LiveWaypointPick,
  Parameters<typeof prepareLiveWaypointPositions>[0][number]['owner'],
  ReturnType<typeof captureLiveWaypoints>
>;

export const groupWaypointEditor = {
  noun: 'live group waypoint',
  draft: 'group waypoint',
  ownerField: 'groupId',
  ownerLabel: 'Original group',
  ownerAria: 'group',
  empty: 'No original waypoints on visible unlocked complete-group tracks at this frame.',
  help: 'Edits shared path offsets for every group and loose object in this tween, using the selected group’s original first member as the document reference. Preview is unapplied. Dragging normally creates a draft; Use group waypoint draft target copies its coordinates to the numeric fields. Commit records one edit. Author on release saves each completed drag as one edit when enabled.',
  capture: captureLiveGroupWaypoints,
  prepare: prepareLiveGroupWaypointPositions,
  createDrag: createLiveGroupWaypointDrag,
} satisfies WaypointEditorKind<
  LiveGroupWaypointPick,
  Parameters<typeof prepareLiveGroupWaypointPositions>[0][number]['owner'],
  ReturnType<typeof captureLiveGroupWaypoints>
>;

export const movieTreeWaypointEditor = {
  noun: 'live nested movie waypoint',
  draft: 'nested waypoint',
  ownerField: 'shapeId',
  ownerLabel: 'Original artwork',
  ownerAria: 'root',
  empty: 'No original waypoints on visible unlocked root tracks at this frame.',
  help: sharedHelp(
    'nested waypoint',
    'Dragging',
    'Commit records one edit. Author on release is a separate opt-in.',
  ),
  capture: captureLiveMovieTreeWaypoints,
  prepare: prepareLiveMovieTreeWaypointPositions,
  createDrag: createLiveMovieTreeWaypointDrag,
  foreground(owner, front, original) {
    if (!front) return true;
    if (front.layerId !== owner.layerId) return false;
    const layer = original.snapshot.layers.find((l) => l.id === owner.layerId);
    if (!layer) return false;
    const sourceKey = keyAt(layer, original.at),
      ids = new Set(owner.shapeIds);
    // Match actual source expansion, not guessed descendant ID prefixes or
    // proposed artwork. One expansion retains the original layer work budget.
    const originalArtwork = expandSymbols(
      original.snapshot,
      sourceKey.shapes.filter((s) => ids.has(s.id)),
      original.at - sourceKey.frame,
      () => 0,
    );
    original.validate();
    return originalArtwork.some((s) => s.id === front.shapeId);
  },
} satisfies WaypointEditorKind<
  LiveMovieTreeWaypointPick,
  Parameters<typeof prepareLiveMovieTreeWaypointPositions>[0][number]['owner'],
  ReturnType<typeof captureLiveMovieTreeWaypoints>
>;
