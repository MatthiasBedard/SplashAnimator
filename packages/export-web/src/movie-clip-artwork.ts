import type { MovieChange, MovieDescriptor } from '../../scripting/src/movie-clip';

// Embedded in the published renderer. Each hit test paints only the requested pixel.
export function createMovieClipArtwork() {
  const scratch = document.createElement('canvas');
  scratch.width = scratch.height = 1;
  const pixel = scratch.getContext('2d', { willReadFrequently: true })!;
  let ancestor = new DOMMatrix(),
    parentToken: string | undefined;
  let changes = new Map<string, MovieChange>();
  const active = new Map<
    string,
    { descriptor: MovieDescriptor; values: MovieDescriptor; hit: (x: number, y: number) => boolean }
  >();
  return {
    begin() {
      active.clear();
    },
    apply(next: MovieChange[]) {
      changes = new Map(next.map((item) => [item.token, item]));
    },
    clips() {
      return [...active.values()].map((item) => item.descriptor);
    },
    hit(x: number, y: number) {
      let target = [...active.values()].reverse().find((item) => item.hit(x, y));
      let parent = target?.descriptor.parentToken;
      while (parent) {
        const ancestor = active.get(parent);
        if (!ancestor?.values.mouseChildren)
          target = ancestor?.values.mouseEnabled ? ancestor : undefined;
        parent = ancestor?.descriptor.parentToken;
      }
      return target?.descriptor.token;
    },
    hand(token: string) {
      const clip = active.get(token)?.values;
      return clip?.buttonMode && clip.useHandCursor;
    },
    draw(
      ctx: CanvasRenderingContext2D,
      desc: MovieDescriptor,
      draw: (ctx: CanvasRenderingContext2D, frame: number) => void,
      effect: (
        ctx: CanvasRenderingContext2D,
        style: object,
        paint: (dest: CanvasRenderingContext2D) => void,
      ) => void,
    ) {
      const change = changes.get(desc.token);
      const v = { ...desc, ...change?.values };
      // An override belongs to the currently applied effect, including during a frame transition.
      const enabled = (id: MovieDescriptor['appliedEffects'][number]) =>
        change?.effects?.[id] ??
        (desc.appliedEffects.includes(id) && !desc.hiddenEffects?.includes(id));
      v.alpha = (desc.inheritedAlpha ?? 1) * (enabled('opacity') ? v.alpha : 1);
      if (!enabled('blur')) v.blurX = v.blurY = 0;
      if (!enabled('tint')) v.tintAmount = 0;
      if (!enabled('blend')) v.blendMode = 'normal';
      const local = change?.frame ?? desc.currentFrame;
      const parentMatrix = ancestor;
      const parent = parentToken;
      if (parent) desc = { ...desc, parentToken: parent };
      const matrix = new DOMMatrix()
        .translate(v.x, v.y)
        .rotate(desc.rotation)
        .translate(v.pivotX, v.pivotY)
        .rotate(v.rotation - desc.rotation)
        .scale(desc.scaleX ? v.scaleX / desc.scaleX : 1, desc.scaleY ? v.scaleY / desc.scaleY : 1)
        .translate(-v.pivotX, -v.pivotY)
        .rotate(-desc.rotation)
        .translate(-desc.x, -desc.y);
      function paint(target: CanvasRenderingContext2D) {
        const previous = ancestor,
          previousParent = parentToken;
        ancestor = parentMatrix.multiply(matrix);
        parentToken = desc.token;
        target.save();
        try {
          target.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
          if (target !== pixel) target.globalAlpha *= v.alpha;
          if (target === pixel || !(v.blurX || v.blurY || v.tintAmount || v.blendMode !== 'normal' || v.filters?.length))
            draw(target, local);
          else
            effect(
              target,
              {
                blurRadius: { x: v.blurX, y: v.blurY },
                opacity: 1,
                blendMode: v.blendMode === 'normal' ? undefined : v.blendMode,
                tint: v.tintAmount ? { color: v.tintColor, amount: v.tintAmount } : undefined,
                // Authored filters run after the clip's blur, whatever a script does to the blur.
                ...(v.filters?.length ? { filters: v.filters } : {}),
              },
              (dest) => draw(dest, local),
            );
        } finally {
          target.restore();
          ancestor = previous;
          parentToken = previousParent;
        }
      }
      if (ctx !== pixel)
        active.set(desc.token, {
          descriptor: desc,
          values: v,
          hit(x, y) {
            if (!v.visible || !v.mouseEnabled) return false;
            pixel.setTransform(1, 0, 0, 1, 0, 0);
            pixel.clearRect(0, 0, 1, 1);
            pixel.translate(-Math.floor(x), -Math.floor(y));
            pixel.transform(
              parentMatrix.a,
              parentMatrix.b,
              parentMatrix.c,
              parentMatrix.d,
              parentMatrix.e,
              parentMatrix.f,
            );
            paint(pixel);
            return pixel.getImageData(0, 0, 1, 1).data[3] !== 0;
          },
        });
      if (v.visible) paint(ctx);
    },
  };
}
