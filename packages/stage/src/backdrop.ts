import type { Matrix } from '../../geometry/src/affine';

/** How a camera-aware draw relates the cached raster to the current view. */
export type BackdropView = {
  /** Document to device pixels for the current view. */
  camera: Matrix;
  /** The scene key without the camera's zoom: equal keys differ only by zoom. */
  scaleKey: string;
  /** Repaint a raster that is only an approximation of the current view. */
  settle: boolean;
  /** Most extra device pixels kept around the viewport so a pan can reuse them. */
  marginPixels?: number;
  /** Paints what must show at once, such as the document's page, under a raster that is
   * drawn shifted or scaled and may not cover the whole view yet. */
  underlay?: () => void;
};
/** Default most extra device pixels kept around the viewport so a pan can reuse them. */
export const BACKDROP_MARGIN_PIXELS = 24 * 1024 * 1024;

/** One viewport-sized raster. The scene and source keys are compared separately.
 * A null scene key bypasses reuse for transient previews. Failed paints never cache.
 *
 * With a view, the raster also covers a margin around the viewport and remembers the camera
 * it was painted with. A pan within the margin draws it shifted instead of repainting the
 * scene, and a zoom draws it scaled until the caller settles it: dense artwork stays
 * responsive while the view moves.
 */
export class StageBackdrop {
  private canvas?: HTMLCanvasElement;
  private key: string | null = null;
  private sourceKey?: string;
  private scaleKey?: string;
  private camera?: Matrix;
  private margin = 0;
  private viewSize?: { width: number; height: number };

  clear() {
    if (this.canvas) this.canvas.width = this.canvas.height = 0;
    this.canvas = undefined;
    this.key = null;
    this.sourceKey = undefined;
    this.scaleKey = undefined;
    this.camera = undefined;
  }

  updateRegion(
    width: number, height: number, key: string,
    before: string, after: string,
    region: { x: number; y: number; width: number; height: number },
    paint: (ctx: CanvasRenderingContext2D, offset: number) => void,
    camera?: Matrix,
  ) {
    const canvas = this.canvas, margin = this.margin;
    if (!canvas || this.viewSize?.width !== width || this.viewSize.height !== height ||
      this.key !== key || this.sourceKey !== before) return;
    // A raster drawn shifted or scaled does not line up with the region.
    if (this.camera && (!camera || camera.some((value, i) => value !== this.camera![i]))) return;
    const ctx = canvas.getContext('2d')!;
    this.key = null;
    ctx.save();
    try {
      ctx.resetTransform();
      const clip = new Path2D();
      clip.rect(region.x + margin, region.y + margin, region.width, region.height);
      ctx.clip(clip);
      paint(ctx, margin);
      this.key = key;
      this.sourceKey = after;
    } finally {
      ctx.restore();
    }
  }

  /** Draws the cached scene. With a view, returns false when what it drew was shifted by a
   * fraction of a pixel or scaled, so the caller can settle it once the view rests. */
  draw(
    target: CanvasRenderingContext2D,
    width: number,
    height: number,
    key: string | null,
    paint: (ctx: CanvasRenderingContext2D, offset: number) => void,
    sourceKey?: string,
    view?: BackdropView,
  ): boolean {
    const camera = key === null ? undefined : view?.camera;
    if (camera && this.canvas && this.key !== null && this.sourceKey === sourceKey && this.camera) {
      const [a, b, c, d, e, f] = this.camera;
      const linear = camera[0] === a && camera[1] === b && camera[2] === c && camera[3] === d;
      const dx = camera[4] - e, dy = camera[5] - f, whole = Number.isInteger(dx) && Number.isInteger(dy);
      if (key === this.key && linear && this.viewSize?.width === width && this.viewSize.height === height &&
          Math.abs(dx) <= this.margin && Math.abs(dy) <= this.margin && (whole || !view!.settle)) {
        this.blit(target, [1, 0, 0, 1, dx - this.margin, dy - this.margin]);
        return whole;
      }
      // Only the zoom changed: show the old raster scaled to the new view until it settles.
      const det = a * d - b * c;
      if (!view!.settle && view!.scaleKey === this.scaleKey && det) {
        const inverse: Matrix = [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
        const [p, q, r, s, t, u] = camera, [ia, ib, ic, id, ie, iff] = inverse;
        const relative: Matrix = [p * ia + r * ib, q * ia + s * ib, p * ic + r * id, q * ic + s * id,
          p * ie + r * iff + t, q * ie + s * iff + u];
        view!.underlay?.();
        this.blit(target, [relative[0], relative[1], relative[2], relative[3],
          relative[4] - this.margin * (relative[0] + relative[2]), relative[5] - this.margin * (relative[1] + relative[3])]);
        return false;
      }
    }
    // The margin grows the raster by at most the margin pixels and at most half the viewport.
    const marginPixels = Math.max(0, view?.marginPixels ?? BACKDROP_MARGIN_PIXELS);
    const margin = camera ? Math.max(0, Math.floor(Math.min(Math.max(width, height) / 2,
      (Math.sqrt((width + height) ** 2 + 4 * marginPixels) - (width + height)) / 4))) : 0;
    const canvas = (this.canvas ??= document.createElement('canvas'));
    if (canvas.width !== width + 2 * margin || canvas.height !== height + 2 * margin) {
      canvas.width = width + 2 * margin;
      canvas.height = height + 2 * margin;
      this.key = null;
    }
    if (key === null || key !== this.key || sourceKey !== this.sourceKey || margin !== this.margin ||
        (camera && !this.camera?.every((value, i) => value === camera[i])) || (!camera && this.camera)) {
      this.key = null;
      this.margin = margin;
      const ctx = canvas.getContext('2d')!;
      ctx.resetTransform();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      try {
        paint(ctx, margin);
      } finally {
        ctx.restore();
      }
      this.key = key;
      this.sourceKey = sourceKey;
      this.scaleKey = view?.scaleKey;
      this.camera = camera && [...camera];
      this.viewSize = { width, height };
    }
    this.blit(target, [1, 0, 0, 1, -margin, -margin]);
    return true;
  }

  private blit(target: CanvasRenderingContext2D, transform: Matrix) {
    target.save();
    try {
      target.setTransform(...transform);
      target.drawImage(this.canvas!, 0, 0);
    } finally {
      target.restore();
    }
  }
}
