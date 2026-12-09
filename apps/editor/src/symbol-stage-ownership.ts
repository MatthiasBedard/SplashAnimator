import { clone, keyAt, symbolLayers, validateProject, type Project, type Vector } from '../../../packages/document/src';
import { validateLiveGraphicData } from '../../../packages/document/src/live-motion';
import { selectionTrajectoryStamp as stamp } from '../../../packages/animation/src/selection-trajectory';
import {
  nestedSymbolEditContext,
  symbolEditContext,
  type SymbolEditContext,
} from '../../../packages/geometry/src/symbol-context';

import { prepareTimelineFrameInsertion } from './timeline-keyframe';

// Resolve the same sampled instance pose when opening and validating its stage context.
export function stageSymbolEditContext(project: Project, layerId: string, instanceId: string, frame: number) {
  const layer = project.layers.find(item => item.id === layerId);
  const interior = layer?.liveMotionSpans?.some(span => span.start < frame && frame < span.end);
  const view = interior ? prepareTimelineFrameInsertion(clone(project), layerId, frame, 'key') : project;
  return symbolEditContext(view, layerId, instanceId, frame);
}

type SymbolStageLocation = Readonly<{ layerId: string; frame: number }>;

/** Snapshot explicit original storage coordinates, never a sampled display key. */
function snapshotSymbolStageLocation(
  value: SymbolStageLocation,
): SymbolStageLocation {
  validateLiveGraphicData(value);
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    throw Error('Choose an original symbol layer and stored keyframe.');
  const fields = Object.getOwnPropertyDescriptors(value),
    layer = fields.layerId,
    frame = fields.frame;
  if (
    Reflect.ownKeys(fields).length !== 2 ||
    !layer?.enumerable ||
    !frame?.enumerable ||
    !('value' in layer) ||
    !('value' in frame) ||
    typeof layer.value !== 'string' ||
    !layer.value ||
    typeof frame.value !== 'number' ||
    !Number.isSafeInteger(frame.value) ||
    frame.value < 0
  )
    throw Error('Choose an original symbol layer and stored keyframe.');
  return { layerId: layer.value, frame: frame.value };
}

export type SymbolStagePath = {
  layerId: string;
  instanceId: string;
  frame: number;
  groups?: string[];
  children: { instanceId: string; location?: SymbolStageLocation; groups?: string[] }[];
};
function fields(value: object, keys: string[]) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    throw Error('Choose an original symbol stage path.');
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (
    Reflect.ownKeys(descriptors).length !== keys.length ||
    keys.some((key) => !descriptors[key]?.enumerable || !('value' in descriptors[key]))
  )
    throw Error('Symbol stage path requires original data fields.');
  return descriptors;
}
function groupPath(value: unknown): unknown[] {
  if (!Array.isArray(value)) return [];
  const length = Object.getOwnPropertyDescriptor(value, 'length')!.value;
  return Array.from({ length }, (_, index) => Object.getOwnPropertyDescriptor(value, String(index))?.value);
}
export function admitSymbolGroup(instance: Vector | undefined, captured: unknown) {
  const groups = groupPath(captured);
  const original = groupPath(instance && Object.getOwnPropertyDescriptor(instance, 'groups')?.value);
  if (!groups.length || groups.length !== original.length ||
      groups.some((group, i) => typeof group !== 'string' || group !== original[i]))
    throw Error('The original symbol is outside the captured group.');
}
/** Reconstruct only original root-instance/ancestor ownership. Rendered context
 * and proposed artwork never select a definition or nested instance. */
export function admitSymbolStageContext(
  project: Project,
  path: SymbolStagePath,
  symbolId: string,
  context: SymbolEditContext,
): void {
  validateLiveGraphicData({ project, path, context });
  const source = stamp([project, path, context]);
  validateProject(project);
  const root = fields(path, ['layerId', 'instanceId', 'frame', 'children', ...(Object.hasOwn(path, 'groups') ? ['groups'] : [])]),
    layerId = root.layerId.value,
    instanceId = root.instanceId.value,
    frame = root.frame.value,
    children = root.children.value;
  if (
    typeof layerId !== 'string' ||
    !layerId ||
    typeof instanceId !== 'string' ||
    !instanceId ||
    typeof frame !== 'number' ||
    !Number.isSafeInteger(frame) ||
    frame < 0 ||
    frame >= project.duration ||
    !Array.isArray(children)
  )
    throw Error('Choose an original stage instance and integer frame.');
  const layer = project.layers.find((l) => l.id === layerId),
    instance = layer && keyAt(layer, frame).shapes.find((s) => s.id === instanceId);
  if (root.groups) admitSymbolGroup(instance, root.groups.value);
  let definition = project.symbols?.find((s) => s.id === instance?.symbolId),
    resolved = stageSymbolEditContext(project, layerId, instanceId, frame);
  for (const child of children) {
    if (!definition) throw Error('Original enclosing definition disappeared.');
    const keys = Object.hasOwn(child, 'location') ? ['instanceId', 'location'] : ['instanceId'],
      own = fields(child, Object.hasOwn(child, 'groups') ? [...keys, 'groups'] : keys),
      id = own.instanceId.value,
      location =
        own.location?.value === undefined
          ? undefined
          : snapshotSymbolStageLocation(own.location.value);
    if (typeof id !== 'string' || !id) throw Error('Choose an original nested instance.');
    const track = location
      ? symbolLayers(definition).find((l) => l.id === location.layerId)
      : undefined;
    const artwork = location && track ? keyAt(track, location.frame).shapes : definition.shapes;
    const nested = artwork.find((s) => s.id === id);
    if (own.groups) admitSymbolGroup(nested, own.groups.value);
    resolved = nestedSymbolEditContext(resolved, definition, id, project.symbols ?? [], location);
    definition = project.symbols?.find((s) => s.id === nested?.symbolId);
  }
  if (
    !definition ||
    definition.id !== symbolId ||
    stamp(resolved) !== stamp(context) ||
    stamp([project, path, context]) !== source
  )
    throw Error(
      'Original stage ancestry or captured context changed. Cancel and reopen symbol editing.',
    );
}

/** The stage context the captured path resolves to in `project` now: the surrounding
 * stage artwork shown while editing in place. Another device's edit can change it. */
export function resolveSymbolStageContext(project: Project, path: SymbolStagePath): SymbolEditContext {
  const layer = project.layers.find((l) => l.id === path.layerId),
    instance = layer && keyAt(layer, path.frame).shapes.find((s) => s.id === path.instanceId);
  let definition = project.symbols?.find((s) => s.id === instance?.symbolId),
    resolved = stageSymbolEditContext(project, path.layerId, path.instanceId, path.frame);
  for (const child of path.children) {
    if (!definition) throw Error('Original enclosing definition disappeared.');
    const track = child.location ? symbolLayers(definition).find((l) => l.id === child.location!.layerId) : undefined;
    const artwork = child.location && track ? keyAt(track, child.location.frame).shapes : definition.shapes;
    const nested = artwork.find((s) => s.id === child.instanceId);
    resolved = nestedSymbolEditContext(resolved, definition, child.instanceId, project.symbols ?? [], child.location);
    definition = project.symbols?.find((s) => s.id === nested?.symbolId);
  }
  return resolved;
}
