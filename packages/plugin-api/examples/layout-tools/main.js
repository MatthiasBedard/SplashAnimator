// Layout Tools: three commands that change the document, each as one Undo step.
'use strict';

/**
 * The layer and keyframe of the selection, and the selected shapes on it. On a frame between
 * keyframes this is the keyframe before it, as when you edit on that frame.
 * @param {SplashPlugin.Project} project
 */
async function selectedShapes(project) {
  const selection = await splash.selection.get();
  const layer = project.layers.find(item => item.id === selection.layerId);
  const key = layer && splash.util.keyAt(layer, selection.frame);
  const chosen = new Set(selection.shapeIds);
  const shapes = key ? key.shapes.filter(shape => chosen.has(shape.id)) : [];
  if (!layer || !shapes.length) throw new Error('Select some shapes first.');
  if (layer.locked) throw new Error(`Unlock the layer "${layer.name}" first.`);
  // Paint on a Merge Drawing layer joins with what it touches, which a plugin should not decide.
  if (layer.drawingMode === 'merge') throw new Error('Use a layer in Object drawing mode.');
  return shapes;
}

/** The box around shapes, ignoring their rotation. @param {SplashPlugin.Shape[]} shapes */
function bounds(shapes) {
  const left = Math.min(...shapes.map(shape => shape.x)), top = Math.min(...shapes.map(shape => shape.y));
  const right = Math.max(...shapes.map(shape => shape.x + shape.width)), bottom = Math.max(...shapes.map(shape => shape.y + shape.height));
  return { left, top, width: right - left, height: bottom - top };
}

splash.commands.register('arrange-grid', async () => {
  const project = await splash.document.get();
  const shapes = await selectedShapes(project);
  // Start from the settings used last time.
  const last = /** @type {{ gap?: number, align?: string }} */ ((await splash.storage.get('grid')) ?? {});
  const values = await splash.ui.form({
    title: 'Arrange in grid',
    description: `Lays out ${shapes.length} selected shapes in rows, from the top left, in the order they are on the stage.`,
    submitLabel: 'Arrange',
    fields: [
      { id: 'columns', type: 'number', label: 'Columns', min: 1, max: 100, step: 1, default: Math.min(100, Math.ceil(Math.sqrt(shapes.length))) },
      { id: 'gap', type: 'number', label: 'Gap', hint: 'Pixels between cells.', min: 0, max: 1000, default: typeof last.gap === 'number' ? last.gap : 10 },
      { id: 'align', type: 'select', label: 'In each cell', default: last.align === 'corner' ? 'corner' : 'center', options: [
        { value: 'center', label: 'Center' },
        { value: 'corner', label: 'Top left' },
      ] },
    ],
  });
  if (!values) return; // Cancelled.
  await splash.storage.set('grid', { gap: values.gap, align: values.align });
  const columns = Math.round(Number(values.columns)), gap = Number(values.gap);
  const box = bounds(shapes);
  const cellWidth = Math.max(...shapes.map(shape => shape.width)), cellHeight = Math.max(...shapes.map(shape => shape.height));
  // Rows top to bottom, then left to right, so the grid keeps the order you see.
  const ordered = [...shapes].sort((a, b) => Math.round(a.y - b.y) || a.x - b.x);
  ordered.forEach((shape, index) => {
    const column = index % columns, row = Math.floor(index / columns);
    const inset = values.align === 'center' ? 0.5 : 0;
    shape.x = box.left + column * (cellWidth + gap) + (cellWidth - shape.width) * inset;
    shape.y = box.top + row * (cellHeight + gap) + (cellHeight - shape.height) * inset;
  });
  await splash.document.update(project, 'Arrange in grid');
});

splash.commands.register('center-on-stage', async () => {
  await splash.document.edit('Center on stage', async project => {
    const shapes = await selectedShapes(project);
    const box = bounds(shapes);
    const dx = (project.width - box.width) / 2 - box.left, dy = (project.height - box.height) / 2 - box.top;
    for (const shape of shapes) {
      shape.x += dx;
      shape.y += dy;
    }
  });
});

splash.commands.register('stage-border', async () => {
  const values = await splash.ui.form({
    title: 'Add stage border',
    submitLabel: 'Add',
    fields: [
      { id: 'color', type: 'color', label: 'Color', default: '#000000' },
      { id: 'width', type: 'number', label: 'Width', min: 1, max: 200, default: 4 },
    ],
  });
  if (!values) return;
  await splash.document.edit('Add stage border', project => {
    const width = Number(values.width);
    if (width * 2 >= Math.min(project.width, project.height)) throw new Error('The border would cover the whole stage.');
    // The outline is drawn on the edge of the box: keep it inside the stage.
    const border = splash.create.rectangle({
      x: width / 2, y: width / 2, width: project.width - width, height: project.height - width,
      stroke: String(values.color), strokeWidth: width, fillEnabled: false,
    });
    project.layers.unshift(splash.create.layer('Border', [border]));
  });
  await splash.ui.notify('Added a Border layer at the top.');
});
