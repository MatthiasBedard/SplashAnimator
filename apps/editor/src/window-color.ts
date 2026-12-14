/**
 * The color shown at a point of this window, read from the page itself: canvas pixels, and the
 * backgrounds, fills and text of what lies there. This needs no system eyedropper, so it works
 * the same in the desktop app and in every browser. It cannot see outside the window.
 */
type Rgba = [number, number, number, number];

let probe: CanvasRenderingContext2D | null | undefined;
function probeContext() {
  if (probe === undefined) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    probe = canvas.getContext('2d', { willReadFrequently: true });
  }
  return probe;
}

/** A CSS color as channels, through the canvas so every notation the browser knows is read. */
function cssColor(value: string): Rgba | undefined {
  if (!value || value === 'none' || value === 'transparent') return;
  const ctx = probeContext();
  if (!ctx) return;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = '#000000';
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return a ? [r, g, b, a / 255] : undefined;
}

/** The pixel of a canvas or image under the point. */
function pixel(source: HTMLCanvasElement | HTMLImageElement, x: number, y: number): Rgba | undefined {
  const ctx = probeContext(), box = source.getBoundingClientRect();
  const width = source instanceof HTMLCanvasElement ? source.width : source.naturalWidth;
  const height = source instanceof HTMLCanvasElement ? source.height : source.naturalHeight;
  if (!ctx || !box.width || !box.height || !width || !height) return;
  try {
    ctx.clearRect(0, 0, 1, 1);
    ctx.drawImage(source,
      Math.max(0, Math.min(width - 1, Math.floor((x - box.left) * width / box.width))),
      Math.max(0, Math.min(height - 1, Math.floor((y - box.top) * height / box.height))), 1, 1, 0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return a ? [r, g, b, a / 255] : undefined;
  } catch {
    // An image from another site cannot be read.
    return;
  }
}

function paintOf(element: Element, x: number, y: number): Rgba | undefined {
  if (element instanceof HTMLCanvasElement || element instanceof HTMLImageElement) return pixel(element, x, y);
  const style = getComputedStyle(element);
  const opacity = Number(style.opacity);
  const faded = (color: Rgba | undefined): Rgba | undefined =>
    color && [color[0], color[1], color[2], color[3] * (Number.isFinite(opacity) ? opacity : 1)];
  if (element instanceof SVGGeometryElement || element instanceof SVGTextContentElement)
    return faded(cssColor(style.fill) ?? cssColor(style.stroke));
  if (element instanceof HTMLInputElement && element.type === 'color') return cssColor(element.value);
  return faded(cssColor(style.backgroundColor));
}

const hex = (value: number) => Math.round(Math.max(0, Math.min(255, value))).toString(16).padStart(2, '0');

/** The opaque `#rrggbb` shown at a viewport point, leaving out `ignore` and what is inside it. */
export function windowColorAt(x: number, y: number, ignore?: Element | null): string {
  let color: Rgba = [255, 255, 255, 0];
  for (const element of document.elementsFromPoint(x, y)) {
    if (ignore && (element === ignore || ignore.contains(element))) continue;
    const under = paintOf(element, x, y);
    if (!under) continue;
    // What was found so far lies over this element.
    const alpha = color[3] + under[3] * (1 - color[3]);
    color = [0, 1, 2].map(i => (color[i] * color[3] + under[i] * under[3] * (1 - color[3])) / alpha) as never as Rgba;
    color[3] = alpha;
    if (alpha >= 0.999) break;
  }
  // Anything still see-through lies on the page's white.
  return '#' + [0, 1, 2].map(i => hex(color[i] * color[3] + 255 * (1 - color[3]))).join('');
}

/**
 * Draws the `span` by `span` CSS pixels of the window around a viewport point over the whole of
 * `ctx`, enlarged without smoothing. Canvases and images show their pixels; everything else is
 * the flat color it has at the point.
 */
export function drawWindowPatch(ctx: CanvasRenderingContext2D, x: number, y: number, span: number, ignore?: Element | null) {
  const { width, height } = ctx.canvas;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  // Bottom to top, as the window paints them.
  for (const element of document.elementsFromPoint(x, y).reverse()) {
    if (ignore && (element === ignore || ignore.contains(element))) continue;
    if (element instanceof HTMLCanvasElement || element instanceof HTMLImageElement) {
      const box = element.getBoundingClientRect();
      const wide = element instanceof HTMLCanvasElement ? element.width : element.naturalWidth;
      const high = element instanceof HTMLCanvasElement ? element.height : element.naturalHeight;
      if (!box.width || !box.height || !wide || !high) continue;
      const sx = wide / box.width, sy = high / box.height;
      // The source cell under the pointer is centred, as `windowColorAt` reads it.
      const left = (Math.floor((x - box.left) * sx) + 0.5) / sx - span / 2;
      const top = (Math.floor((y - box.top) * sy) + 0.5) / sy - span / 2;
      // Only the part inside the picture, placed where it belongs.
      const x0 = Math.max(0, left), y0 = Math.max(0, top);
      const x1 = Math.min(box.width, left + span), y1 = Math.min(box.height, top + span);
      if (x1 <= x0 || y1 <= y0) continue;
      try {
        ctx.drawImage(element, x0 * sx, y0 * sy, (x1 - x0) * sx, (y1 - y0) * sy,
          (x0 - left) * width / span, (y0 - top) * height / span, (x1 - x0) * width / span, (y1 - y0) * height / span);
      } catch {
        // A picture that cannot be drawn is left out.
      }
      continue;
    }
    const color = paintOf(element, x, y);
    if (!color) continue;
    ctx.fillStyle = `rgb(${color[0]} ${color[1]} ${color[2]} / ${color[3]})`;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();
}
