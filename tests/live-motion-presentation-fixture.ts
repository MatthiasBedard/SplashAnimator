export { prepareLiveMotionFrameCapture } from '../packages/animation/src/live-motion-presentation';
export { exportPNGFrame } from '../apps/editor/src/export-png';
import { newProject, newLayer, type SymbolDefinition, type Vector } from '../packages/document/src';
import { prepareCreateLiveMotionSpans } from '../packages/animation/src/live-motion';
import { symbolInstance } from '../packages/geometry/src/symbols';

export function livePresentationFixture(mode = 'graphic') {
  const p = newProject();
  p.width = 160;
  p.height = 80;
  p.duration = 10;
  p.background = '#ffffff';
  const rect = (id: string, fill: string): Vector => ({
    id,
    kind: 'rectangle',
    x: 0,
    y: 0,
    width: 20,
    height: 20,
    rotation: 0,
    fill,
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  });
  p.layers[0].id = 'live';
  p.layers[0].keys = [
    { frame: 0, shapes: [rect('red', '#ff0000')] },
    { frame: 4, shapes: [{ ...rect('red', '#ff0000'), x: 80 }] },
    { frame: 8, shapes: [] },
  ];
  // The child holds one authored pose per frame, ending on an edited pose.
  const childKeys = [0, 20, 40, 60, 120].map((x, frame) => ({
    frame,
    shapes: [{ ...rect('blue', '#0000ff'), x }],
  }));
  const symbols: SymbolDefinition[] = [
    {
      id: 'child',
      name: 'Child',
      width: 160,
      height: 20,
      shapes: childKeys[0].shapes,
      timeline: { duration: 5, keys: childKeys.slice(1) },
    },
  ];
  p.symbols = symbols;
  let instance = { ...symbolInstance(symbols[0], 0, 40), id: 'instance' };
  if (mode === 'movie')
    instance = { ...instance, symbolPlayback: { mode: 'movie', firstFrame: 2 } };
  if (mode === 'button') {
    const button = {
      id: 'button',
      name: 'Button',
      width: 160,
      height: 20,
      shapes: [
        {
          ...symbolInstance(symbols[0], 0, 0),
          id: 'inside',
          symbolPlayback: { mode: 'movie' as const, firstFrame: 2 },
        },
      ],
      buttonStates: { up: 0, over: 0, down: 0, hit: 0 },
    };
    symbols.push(button);
    instance = { ...symbolInstance(button, 0, 40), id: 'instance' };
  }
  p.layers.push({
    ...newLayer('Held graphic'),
    id: 'graphic',
    keys: [
      { frame: 0, shapes: [] },
      { frame: 1, shapes: [instance] },
    ],
  });
  p.frameScripts = [
    { frame: 0, source: "throw new Error('Live read-only preview must remain script-free');" },
  ];
  return prepareCreateLiveMotionSpans(p, [
    { layerId: 'live', span: { id: 'span', start: 0, end: 4, ease: 'linear' } },
  ]);
}
