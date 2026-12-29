type Point = { x: number; y: number };

function distanceToBone(p: Point, head: Point, tail: Point) {
  const dx = tail.x - head.x, dy = tail.y - head.y;
  const t = Math.max(0, Math.min(1, ((p.x - head.x) * dx + (p.y - head.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - head.x - dx * t, p.y - head.y - dy * t);
}

/**
 * Skin weights for one rest point: it follows its nearest bone, and blends with the second
 * nearest only close to where they meet, so limbs stay rigid and joints bend smoothly.
 * The published player uses this too, so keep it free of imports.
 */
export function pointWeights(p: Point, bones: { index: number; head: Point; tail: Point; length: number }[]) {
  if (bones.length === 1) return [{ index: bones[0].index, weight: 1 }];
  const ranked = bones.map(bone => ({ index: bone.index, distance: distanceToBone(p, bone.head, bone.tail), length: bone.length }))
    .sort((a, b) => a.distance - b.distance).slice(0, 2);
  const softness = Math.max(1e-6, Math.min(ranked[0].length, ranked[1].length) * 0.3);
  const t = Math.min(1, (ranked[1].distance - ranked[0].distance) / softness);
  const first = 0.5 + 0.5 * t * t * (3 - 2 * t);
  return first === 1 ? [{ index: ranked[0].index, weight: 1 }]
    : [{ index: ranked[0].index, weight: first }, { index: ranked[1].index, weight: 1 - first }];
}
