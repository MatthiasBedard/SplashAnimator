// Sprite Sheet: an exporter. It renders each frame with the editor, draws the frames into one image
// with OffscreenCanvas (plugins run in a worker) and returns the image with a JSON atlas.
'use strict';

const MAX_SIDE = 16384;

/** A file name made of the document's name. @param {string} name */
const fileName = name => name.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'sprites';

/** A frame of the document as an image. @param {number} frame @param {number} scale @param {boolean} transparent */
async function render(frame, scale, transparent) {
  const png = await splash.render.frame({ frame, scale, transparent });
  return createImageBitmap(new Blob([png], { type: 'image/png' }));
}

splash.exporters.register('sprite-sheet', async ({ options, range }) => {
  const info = await splash.document.info();
  const scale = Number(options.scale), padding = Math.round(Number(options.padding)), transparent = options.transparent === true;
  const count = range.end - range.start + 1;

  // Every frame has the size of the first, so the first one sets out the grid.
  const first = await render(range.start, scale, transparent);
  const cellWidth = first.width + padding * 2, cellHeight = first.height + padding * 2;
  const columns = Math.min(count, Math.round(Number(options.columns)) || Math.ceil(Math.sqrt((count * cellHeight) / cellWidth)));
  const width = columns * cellWidth, height = Math.ceil(count / columns) * cellHeight;
  if (width > MAX_SIDE || height > MAX_SIDE)
    throw new Error(`The sheet would be ${width} × ${height} pixels, more than ${MAX_SIDE} on a side. Lower the scale or export fewer frames.`);
  const sheet = new OffscreenCanvas(width, height);
  const context = sheet.getContext('2d');
  if (!context) throw new Error('This browser cannot draw images in a plugin.');

  const frames = [];
  for (let index = 0; index < count; index++) {
    if (index && index % 10 === 0) await splash.ui.notify(`Rendered ${index} of ${count} frames`);
    const image = index === 0 ? first : await render(range.start + index, scale, transparent);
    const x = (index % columns) * cellWidth + padding, y = Math.floor(index / columns) * cellHeight + padding;
    context.drawImage(image, x, y);
    // Timeline frames count from 1, as the editor shows them.
    frames.push({ frame: range.start + index + 1, x, y, width: image.width, height: image.height });
    image.close();
  }
  const png = new Uint8Array(await (await sheet.convertToBlob({ type: 'image/png' })).arrayBuffer());

  const name = fileName(info.name);
  const atlas = { image: `${name}.png`, width, height, frameRate: info.fps, scale, frames };
  return { files: [{ path: `${name}.png`, data: png }, { path: `${name}.json`, data: JSON.stringify(atlas, null, 2) }] };
});
