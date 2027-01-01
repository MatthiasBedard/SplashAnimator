/** The Clipboard tool: an area of the drawing area, in view units, that is copied as a picture. */
export type CaptureRect = { x: number; y: number; width: number; height: number };
export type CaptureView = { width: number; height: number };
export type CaptureHandle = { name: string; x: -1 | 0 | 1; y: -1 | 0 | 1 };

export const captureHandles: CaptureHandle[] = [
  { name: 'top left', x: -1, y: -1 },
  { name: 'top', x: 0, y: -1 },
  { name: 'top right', x: 1, y: -1 },
  { name: 'right', x: 1, y: 0 },
  { name: 'bottom right', x: 1, y: 1 },
  { name: 'bottom', x: 0, y: 1 },
  { name: 'bottom left', x: -1, y: 1 },
  { name: 'left', x: -1, y: 0 },
];

/** A smaller area is too easy to lose under its own handles. */
export const minimumCaptureSize = 8;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/** The area between the press and the pointer, kept inside the drawing area. */
export function captureFromDrag(
  from: { x: number; y: number }, to: { x: number; y: number }, view: CaptureView,
): CaptureRect {
  const left = clamp(Math.min(from.x, to.x), 0, view.width), right = clamp(Math.max(from.x, to.x), 0, view.width);
  const top = clamp(Math.min(from.y, to.y), 0, view.height), bottom = clamp(Math.max(from.y, to.y), 0, view.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Move the whole area; it stops at the edges of the drawing area and keeps its size. */
export function moveCapture(rect: CaptureRect, dx: number, dy: number, view: CaptureView): CaptureRect {
  return {
    ...rect,
    x: clamp(rect.x + dx, 0, view.width - rect.width),
    y: clamp(rect.y + dy, 0, view.height - rect.height),
  };
}

/** Drag one edge or corner. The opposite side stays where it is. */
export function resizeCapture(
  rect: CaptureRect, handle: Pick<CaptureHandle, 'x' | 'y'>, dx: number, dy: number, view: CaptureView,
  minimum = minimumCaptureSize,
): CaptureRect {
  let left = rect.x, right = rect.x + rect.width, top = rect.y, bottom = rect.y + rect.height;
  if (handle.x < 0) left = clamp(left + dx, 0, right - minimum);
  if (handle.x > 0) right = clamp(right + dx, left + minimum, Math.max(view.width, left + minimum));
  if (handle.y < 0) top = clamp(top + dy, 0, bottom - minimum);
  if (handle.y > 0) bottom = clamp(bottom + dy, top + minimum, Math.max(view.height, top + minimum));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Bring an area back inside a drawing area that changed size. */
export function fitCapture(rect: CaptureRect, view: CaptureView): CaptureRect {
  const width = Math.min(rect.width, view.width), height = Math.min(rect.height, view.height);
  return { x: clamp(rect.x, 0, view.width - width), y: clamp(rect.y, 0, view.height - height), width, height };
}

/** The whole device pixels the area covers; undefined when it covers none. */
export function capturePixels(rect: CaptureRect, view: CaptureView, pixelRatio: number) {
  const inside = fitCapture(rect, view);
  const left = Math.round(inside.x * pixelRatio), top = Math.round(inside.y * pixelRatio);
  const width = Math.round((inside.x + inside.width) * pixelRatio) - left;
  const height = Math.round((inside.y + inside.height) * pixelRatio) - top;
  if (!(width >= 1 && height >= 1)) return undefined;
  return { left, top, width, height };
}

export function canCopyPicture(clipboard: Pick<Clipboard, 'write'> | undefined) {
  return typeof clipboard?.write === 'function' && typeof ClipboardItem !== 'undefined';
}

/**
 * Put a painted canvas on the system clipboard as a PNG. Call it in the click itself: the
 * browser only accepts the write while the press still counts as the user's action, so the
 * PNG is handed over as a promise.
 */
export async function copyCanvasPicture(clipboard: Pick<Clipboard, 'write'>, canvas: HTMLCanvasElement) {
  const png = new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('The picture could not be encoded.')), 'image/png'));
  void png.catch(() => {}); // The clipboard can refuse before it reads the promise.
  await Promise.all([clipboard.write([new ClipboardItem({ 'image/png': png })]), png]);
}
