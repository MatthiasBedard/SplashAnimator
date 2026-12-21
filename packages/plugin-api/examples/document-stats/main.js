// Document Stats: the code behind a panel. The panel shows what this code sends it, and sends back
// the buttons the user presses. It listens for changes only while the panel is open.
'use strict';

/** What the panel shows. */
async function stats() {
  const project = await splash.document.get();
  const selection = await splash.selection.get();
  let keyframes = 0, shapes = 0;
  for (const layer of project.layers) {
    keyframes += layer.keys.length;
    for (const key of layer.keys) shapes += key.shapes.length;
  }
  const layer = project.layers.find(item => item.id === selection.layerId);
  const key = layer && splash.util.keyAt(layer, selection.frame);
  return {
    name: project.name,
    stage: `${project.width} × ${project.height} at ${project.fps} fps`,
    frames: project.duration,
    layers: project.layers.length,
    keyframes,
    shapes,
    symbols: project.symbols ? project.symbols.length : 0,
    assets: project.assets.length,
    frame: selection.frame + 1,
    layer: layer ? layer.name : '',
    onFrame: key ? key.shapes.length : 0,
    selected: selection.shapeIds.length,
  };
}

/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer;
// The frame changes many times a second while the movie plays: count once things rest.
function refreshSoon() {
  clearTimeout(timer);
  timer = setTimeout(() => void stats().then(values => splash.ui.postMessage('stats', values)), 150);
}

splash.on('panelmessage', async ({ panel, data }) => {
  if (panel !== 'stats') return;
  const message = /** @type {{ type?: string } | null} */ (data);
  if (message?.type === 'ready') {
    // The panel opened: listen until it closes.
    splash.on('documentchange', refreshSoon);
    splash.on('selectionchange', refreshSoon);
    refreshSoon();
  } else if (message?.type === 'select-all') {
    const [project, selection] = await Promise.all([splash.document.get(), splash.selection.get()]);
    const layer = project.layers.find(item => item.id === selection.layerId);
    const key = layer && splash.util.keyAt(layer, selection.frame);
    await splash.selection.set({ shapeIds: key ? key.shapes.map(shape => shape.id) : [] });
  } else if (message?.type === 'select-none') {
    await splash.selection.set({ shapeIds: [] });
  }
});

splash.on('panelclose', ({ panel }) => {
  if (panel !== 'stats') return;
  splash.off('documentchange', refreshSoon);
  splash.off('selectionchange', refreshSoon);
  clearTimeout(timer);
});
