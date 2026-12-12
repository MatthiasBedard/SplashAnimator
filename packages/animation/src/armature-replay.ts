import type { Armature, Layer } from '../../document/src';
import { bakeArmatureLayer } from '../../geometry/src/armature';

/*
 * Scripted armature poses as they travel from a frame script to the preview, replays and web
 * export: one entry per overridden armature layer, [layerId, x, y, angles, shifts?]. A pose list
 * on a presentation tick is complete; omitting it keeps the previous list, [] restores the timeline.
 */

export const armaturePosesKey = '$splashArmaturePoses';
export type ArmaturePoseEntry = [string, number, number, number[]] | [string, number, number, number[], number[]];
export const replayArmatureByteLimit = 64 * 1024 * 1024;
export const replayArmatureSize = (entries: readonly ArmaturePoseEntry[]) =>
  new TextEncoder().encode(JSON.stringify(entries)).byteLength;

/** Read scripted pose entries, rejecting anything malformed. */
export function readArmaturePoses(value: unknown): ArmaturePoseEntry[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1000) throw Error('Invalid scripted armature poses.');
  const seen = new Set<string>();
  const finite = (item: unknown) => typeof item === 'number' && Number.isFinite(item) && Math.abs(item) <= 1e7;
  return value.map(entry => {
    if (!Array.isArray(entry) || (entry.length !== 4 && entry.length !== 5)) throw Error('Invalid scripted armature pose.');
    const [layerId, x, y, angles, shifts] = entry;
    if (typeof layerId !== 'string' || !layerId || layerId.length > 200 || seen.has(layerId) || !finite(x) || !finite(y) ||
        !Array.isArray(angles) || !angles.length || angles.length > 1000 || !angles.every(finite) ||
        (entry.length === 5 && (!Array.isArray(shifts) || shifts.length !== angles.length * 2 || !shifts.every(finite))))
      throw Error('Invalid scripted armature pose.');
    seen.add(layerId);
    return entry.length === 5
      ? [layerId, x, y, [...angles], [...shifts]] as ArmaturePoseEntry
      : [layerId, x, y, [...angles]] as ArmaturePoseEntry;
  });
}

/** The `armaturePoses` field of a presentation pose: undefined when the tick doesn't change it. */
export function captureReplayArmatures(pose: object): ArmaturePoseEntry[] | undefined {
  const field = Object.getOwnPropertyDescriptor(pose, 'armaturePoses');
  if (!field) return undefined;
  if (!('value' in field)) throw Error('Invalid replay armature pose field.');
  if (field.value !== undefined) return readArmaturePoses(field.value);
}

/** The armature holding one scripted pose across its span. Springs follow the timeline, so a scripted pose drops them. */
export function scriptedArmature(armature: Armature, entry: ArmaturePoseEntry): Armature {
  if (entry[3].length !== armature.bones.length) throw Error('Invalid scripted armature pose.');
  const pose = { frame: armature.poses[0].frame, x: entry[1], y: entry[2], angles: [...entry[3]], ...(entry[4] ? { shifts: [...entry[4]] } : {}) };
  const bones = armature.bones.map(bone => {
    const rest = { ...bone };
    delete rest.spring;
    return rest;
  });
  return { ...armature, bones, poses: [pose] };
}

/** An armature layer re-baked to show a scripted pose on every frame of its span. */
export function scriptedArmatureLayer(layer: Layer, entry: ArmaturePoseEntry, duration: number): Layer {
  if (!layer.armature) throw Error('Unknown scripted armature.');
  return bakeArmatureLayer({ ...layer, armature: scriptedArmature(layer.armature, entry) }, duration);
}
