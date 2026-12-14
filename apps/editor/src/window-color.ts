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
