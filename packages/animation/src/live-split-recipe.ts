import { validateMotionRotation, type MotionRotation } from '../../document/src/motion-rotation';
import { type MotionContourCorrespondence } from '../../document/src/motion-contour';
import {
  type Layer,
  type LiveMotionSpan,
  type MotionSpanOptions,
  type Project,
  type SymbolDefinition,
  type Vector,
} from '../../document/src';
import { affinePose, motionProgress, resolveAutomaticGradientPairs } from './motion-frames';
import { motionRotationDelta } from './motion-rotation';
import { matchStraightMotionNodes } from './motion-resample';
import { shiftMotionContourStart } from './motion-nodes';
import { keyframeSplitEases } from './motion-keyframe-ease';

/** Shared steps of splitting a live tween at a frame. The root, Graphic, Movie Clip,
 * Movie Clip tree and group splits all derive their two halves the same way; each
 * keeps its own admission checks and proofs around these steps. */

export type SplitPair<T> = [T | undefined, T | undefined];

/** Contour correspondence for each half, including preserved node hints. */
export function splitLiveCorrespondences(
  span: LiveMotionSpan,
  first: readonly Vector[],
  last: readonly Vector[],
): SplitPair<MotionContourCorrespondence> {
  const nodeMatching = span.correspondence?.nodes;
  let correspondences: SplitPair<MotionContourCorrespondence> = [
    nodeMatching ? { nodes: nodeMatching } : undefined,
    span.correspondence,
  ];
  if (span.correspondence?.source) {
    const { source, ...target } = span.correspondence;
    correspondences = [
      {
        source: structuredClone(source),
        ...(target.nodes !== undefined ? { nodes: structuredClone(target.nodes) } : {}),
      },
      Object.keys(target).length ? structuredClone(target) : undefined,
    ];
  }
  if (typeof nodeMatching === 'object' && nodeMatching.hints) {
    let shared: number[][] | undefined;
    first.forEach((shape, i) => {
      const indices: number[][] = [],
        c = span.correspondence!;
      const target = shiftMotionContourStart(last[i], c.start ?? 0, c.reverse ?? false, c.order),
        source = c.source
          ? shiftMotionContourStart(
              shape,
              c.source.start ?? 0,
              c.source.reverse ?? false,
              c.source.order,
            )
          : shape;
      matchStraightMotionNodes(
        source,
        target,
        nodeMatching.hints,
        nodeMatching.curves === true,
        nodeMatching.distance === true,
        (ring) => indices.push(ring),
      );
      if (shared && JSON.stringify(shared) !== JSON.stringify(indices))
        throw Error('Preserved hints require shared expanded indices across artwork.');
      shared = indices;
    });
    const hints = nodeMatching.hints;
    correspondences = [
      {
        ...correspondences[0],
        nodes: {
          ...nodeMatching,
          hints: hints.map((ring, r) => ring.map(([a], i) => [a, shared![r][i]] as const)),
        },
      },
      {
        ...correspondences[1],
        nodes: {
          ...nodeMatching,
          hints: hints.map((ring, r) => ring.map(([, b], i) => [shared![r][i], b] as const)),
        },
      },
    ];
  }
  return correspondences;
}

/** Gradient stop pairing for each half, resolving automatic pairs once for all artwork. */
export function splitLiveGradientOptions(
  span: LiveMotionSpan,
  first: readonly Vector[],
  last: readonly Vector[],
  middle: readonly Vector[],
): SplitPair<MotionSpanOptions> {
  let options: SplitPair<MotionSpanOptions> = [span.options, span.options];
  const matching = span.options?.gradientStops;
  if (typeof matching === 'object') {
    let pairs: readonly (readonly [number, number])[] | undefined =
      matching.pairs === 'auto' ? undefined : matching.pairs;
    if (matching.pairs === 'auto')
      for (let i = 0; i < first.length; i++) {
        const resolved = resolveAutomaticGradientPairs(first[i], last[i]);
        if (!resolved) continue;
        if (pairs && JSON.stringify(pairs) !== JSON.stringify(resolved))
          throw Error(
            'Preserved automatic gradient splits require shared correspondence across artwork.',
          );
        pairs = resolved;
      }
    if (pairs) {
      for (const shape of middle)
        if (shape.gradient) {
          const groups = shape.gradient.stops.filter(
            (stop, i, stops) => i === 0 || stop.offset !== stops[i - 1].offset,
          );
          if (groups.length !== pairs.length)
            throw Error('Preserved gradient pairing requires distinct resolved split groups.');
        }
      options = [
        {
          ...span.options,
          gradientStops: { pairs: pairs.map(([from], i) => [from, i] as const) },
        },
        { ...span.options, gradientStops: { pairs: pairs.map(([, to], i) => [i, to] as const) } },
      ];
    }
  }
  return options;
}

/** Extra turns for each half of an unwrapped rotation. Group splits measure affine
 * angles only for loose roots and always derive turns (see the options). */
export function splitLiveRotations(
  span: LiveMotionSpan,
  first: readonly Vector[],
  last: readonly Vector[],
  middle: readonly Vector[],
  fraction: number,
  {
    ignoreRotationKeys = false,
    affineAngle = () => true,
  }: { ignoreRotationKeys?: boolean; affineAngle?: (index: number) => boolean } = {},
): SplitPair<MotionRotation> {
  let rotations: SplitPair<MotionRotation> = [span.rotation, span.rotation];
  // Unwrapped angle tracks own both halves, including a half with no interior keys.
  if (
    (ignoreRotationKeys || !span.rotationKeys) &&
    span.rotation &&
    span.rotation.direction !== 'shortest'
  ) {
    const progress = motionProgress(fraction, span.ease),
      rotation = span.rotation;
    const derive = (right: boolean): MotionRotation => {
      const counts = first.map((shape, i) => {
        const angle = (s: Vector) =>
          span.options?.affine && affineAngle(i) ? affinePose(s).rotation : s.rotation;
        const from = angle(shape),
          to = angle(last[i]),
          mid = angle(middle[i]),
          total = motionRotationDelta(from, to, rotation),
          wanted = total * (right ? 1 - progress : progress),
          base = motionRotationDelta(right ? mid : from, right ? to : mid, {
            ...rotation,
            turns: 0,
          });
        const turns = Math.round(
            (wanted - base) / (rotation.direction === 'clockwise' ? 360 : -360),
          ),
          result = { ...rotation, turns };
        validateMotionRotation(result);
        const actual = motionRotationDelta(right ? mid : from, right ? to : mid, result);
        if (
          Math.abs(actual - wanted) >
          32 * Number.EPSILON * Math.max(1, Math.abs(actual), Math.abs(wanted))
        )
          throw Error('Preserved rotation split is numerically unresolved.');
        return turns;
      });
      if (counts.some((turns) => turns !== counts[0]))
        throw Error('Preserved rotation splits require shared extra-turn counts on each half.');
      return { ...rotation, turns: counts[0] };
    };
    rotations = [derive(false), derive(true)];
  }
  return rotations;
}

export type LiveSplitParts = {
  eases: readonly unknown[];
  opacityEases?: readonly unknown[];
  paintEases?: readonly unknown[];
  options: SplitPair<MotionSpanOptions>;
  rotations: SplitPair<MotionRotation>;
  paths: readonly unknown[];
  correspondences: SplitPair<MotionContourCorrespondence>;
};

/** Write the derived parts onto both halves and give the right half its new identity.
 * Fields are written in a fixed order; withPaths runs right after the path so a
 * variant can add its own path-like field in the same place. */
export function applyLiveSplitParts(
  span: LiveMotionSpan,
  halves: LiveMotionSpan[],
  parts: LiveSplitParts,
  at: number,
  rightId: string,
  {
    withPaths,
    check,
  }: {
    withPaths?: (half: LiveMotionSpan, index: number) => void;
    check?: (half: LiveMotionSpan) => void;
  } = {},
) {
  const { eases, opacityEases, paintEases, options, rotations, paths, correspondences } = parts;
  // Effect lanes split like the main timing; a curve that cannot be renormalized is kept whole.
  const fraction = (at - span.start) / (span.end - span.start);
  const effectEases = Object.entries(span.effectEases ?? {}).map(([id, ease]) => [id, keyframeSplitEases(ease, fraction, true)] as const);
  for (let i = 0; i < 2; i++) {
    const half = halves[i];
    half.ease = structuredClone(eases[i]) as LiveMotionSpan['ease'];
    if (opacityEases)
      half.opacityEase = structuredClone(opacityEases[i]) as LiveMotionSpan['opacityEase'];
    if (paintEases) half.paintEase = structuredClone(paintEases[i]) as LiveMotionSpan['paintEase'];
    if (effectEases.length) half.effectEases = Object.fromEntries(effectEases.map(([id, pair]) => [id, structuredClone(pair[i])]));
    if (options[i] !== undefined) half.options = structuredClone(options[i]);
    if (rotations[i] !== undefined) half.rotation = structuredClone(rotations[i]);
    if (paths[i] !== undefined) half.path = structuredClone(paths[i]) as LiveMotionSpan['path'];
    withPaths?.(half, i);
    if (correspondences[i] !== undefined) half.correspondence = structuredClone(correspondences[i]);
    else if (span.correspondence !== undefined) delete half.correspondence;
    check?.(half);
  }
  halves[0].end = at;
  halves[1].id = rightId;
  halves[1].start = at;
}

/** A temporary single-layer project for validating each proof pose. It keeps only
 * bitmap metadata and the given definitions, so no source payload is copied per frame. */
export function splitCheckerProject(
  project: Project,
  layer: Layer,
  symbols: SymbolDefinition[],
): Project {
  return {
    ...project,
    duration: 1,
    symbols,
    layerMasks: undefined,
    frameScripts: undefined,
    frameLabels: undefined,
    frameComments: undefined,
    audioClips: undefined,
    assets: project.assets.map((asset) =>
      asset.bitmap
        ? {
            ...asset,
            bitmap: {
              name: asset.bitmap.name,
              width: asset.bitmap.width,
              height: asset.bitmap.height,
            },
          }
        : asset,
    ),
    layers: [
      {
        ...layer,
        liveMotionSpans: undefined,
        keys: [{ frame: 0, shapes: [] }],
      },
    ],
  };
}
