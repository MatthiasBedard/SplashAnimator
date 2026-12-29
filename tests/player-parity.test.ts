import { writeFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { defaultCamera, defaultDepth } from '../packages/document/src/camera';
import { exportHTML } from '../packages/export-web/src';
import { singlePage } from '../packages/player/src/compile/publish';
import { difference, openPage, useBrowser } from './player/browser';
import { build, instance, layer, project, rectangle, symbol } from './player/build';

// The player draws with the graphics chip; the animation export paints on a 2D canvas. Artwork
// must look the same in both.
useBrowser();
const grad = (kind: string, extra = {}) => ({ kind, from: { x: 0, y: 0 }, to: { x: 60, y: 40 }, stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#0000ff' }], ...extra }) as never;
const text = (content: string, extra = {}) => ({ content, font: 'Arial', size: 20, bold: false, italic: false, align: 'left', ...extra }) as never;
const cases: Record<string, () => ReturnType<typeof project>> = {
  paint: () => project({ layers: [layer('b', [0, [rectangle(0, 0, 400, 300, '#ddeeff')]]), layer('a', [0, [
    rectangle(10, 10, 60, 40, '#ff8800', { strokeWidth: 6, stroke: '#003300' }),
    rectangle(90, 10, 60, 40, '#ff8800', { gradient: grad('linear') }),
    rectangle(170, 10, 60, 40, '#ff8800', { gradient: grad('radial') }),
    rectangle(260, 10, 60, 40, '#ff8800', { rotation: 25, opacity: 0.5 }),
    { ...rectangle(10, 80, 60, 40, '#00aa88'), kind: 'ellipse', strokeWidth: 3 },
    { ...rectangle(90, 80, 60, 40, '#00aa88'), cornerRadius: 12 },
    rectangle(170, 80, 60, 40, '#00aa88', { transform: [1, 0.3, 0.2, 1.2] }),
    rectangle(260, 80, 60, 40, '#00aa88', { blurRadius: 6 }),
    rectangle(10, 150, 60, 40, '#00aa88', { tint: { color: '#ff0000', amount: 0.5 } }),
    rectangle(50, 170, 60, 40, '#00aa88', { blendMode: 'multiply' }),
    rectangle(170, 150, 60, 40, '#00aa88', { strokeWidth: 4, strokeStyle: { kind: 'dashed', dash: 10, gap: 6 } as never }),
    { ...rectangle(250, 150, 120, 30, '#222222'), kind: 'text', text: text('Hello world') },
    { ...rectangle(200, 220, 180, 50, '#222222'), kind: 'text', text: text('Red and big שלום', { runs: [{ start: 0, end: 3, style: { color: '#cc0000', bold: true } }, { start: 8, end: 11, style: { size: 28 } }] }) },
    { ...rectangle(10, 220, 160, 50, '#222222'), kind: 'text', text: text('Wrapped words go to lines', { wrapWidth: 160, align: 'center', lineHeight: 1.2 }) },
  ] as never])] }),
  symbols: () => {
    const leaf = symbol('leaf', [rectangle(0, 0, 20, 20, '#cc0000'), rectangle(20, 20, 20, 20, '#0000cc')]);
    const anim = symbol('anim', [rectangle(0, 0, 40, 40, '#cc0000')], { timeline: { duration: 3, keys: [{ frame: 1, shapes: [rectangle(0, 0, 40, 40, '#00cc00')] }, { frame: 2, shapes: [rectangle(0, 0, 40, 40, '#0000cc')] }] } });
    const masked = symbol('masked', [rectangle(0, 0, 60, 60, '#cc00cc')], { width: 60, height: 60, timeline: { duration: 1, keys: [], layers: [layer('m', [0, [{ ...rectangle(10, 10, 40, 40), kind: 'ellipse' }]])], layerMasks: [{ maskLayerId: 'm', layerIds: ['@base'] }] } });
    const single = (f: number) => ({ symbolPlayback: { mode: 'single' as const, firstFrame: f } });
    return project({ symbols: [leaf, anim, masked], layers: [layer('b', [0, [rectangle(0, 0, 400, 300, '#ddeeff')]]), layer('a', [0, [
      instance(leaf, 10, 10), instance(leaf, 70, 10, { width: 80, height: 60 }), instance(leaf, 200, 10, { rotation: 30, opacity: 0.5 }),
      instance(anim, 260, 10, single(1)), instance(anim, 320, 10, single(2)),
      instance(leaf, 10, 90, { instanceBlur: 4 }), instance(leaf, 70, 90, { instanceTint: { color: '#00ff00', amount: 0.6 } }), instance(leaf, 130, 90, { instanceBlend: 'multiply' }),
      instance(leaf, 190, 90, { instanceShadow: { blurX: 6, blurY: 6, strength: 1, quality: 2, angle: 45, distance: 8, color: '#000000' } as never }),
      instance(leaf, 250, 90, { instanceGlow: { blurX: 8, blurY: 8, strength: 2, quality: 1, color: '#ffaa00' } as never }),
      instance(leaf, 310, 90, { instanceBevel: { blurX: 4, blurY: 4, strength: 1, quality: 1, angle: 45, distance: 4, highlight: '#ffffff', shadow: '#000000', type: 'inner' } as never }),
      instance(masked, 10, 160), instance(masked, 90, 160, { opacity: 0.5 }), instance(masked, 170, 160, { instanceTint: { color: '#ffffff', amount: 0.5 } }),
      instance(leaf, 260, 170, { instanceAdjustColor: { brightness: 20, contrast: 10, saturation: -50, hue: 40 } as never }),
      instance(leaf, 320, 170, { instanceGlow: { blurX: 8, blurY: 8, strength: 2, quality: 1, color: '#00aaff' } as never, instanceBlur: 3 }),
    ]])] });
  },
  masks: () => project({ layers: [layer('b', [0, [rectangle(0, 0, 400, 300, '#ddeeff')]]),
    layer('a', [0, [rectangle(0, 0, 400, 200, '#ff8800', { gradient: grad('linear', { to: { x: 400, y: 0 } }) })]]),
    layer('m', [0, [{ ...rectangle(30, 30, 150, 150), kind: 'ellipse' }, rectangle(200, 40, 100, 100, '#000000', { opacity: 0.5 })]])], layerMasks: [{ maskLayerId: 'm', layerIds: ['a'] }] }),
  ...Object.fromEntries(([
    ['camera moved, turned and zoomed', { x: 30, y: -20, roll: 12, zoom: 130 }, {}],
    ['camera with depth, fog and blur', { x: 20, fog: true, fogStrength: 80, dof: true, focus: 0, focusRange: 50, blur: 10 }, {}],
    ['camera that is tilted', { yaw: 25, pitch: -15 }, { tilt: true, ry: 40, rx: 10 }],
    // Under a layer mask each layer keeps its place in depth, its fog and its blur.
    ['camera with depth, fog and blur under a layer mask', { x: 20, fog: true, fogStrength: 80, dof: true, focus: 0, focusRange: 50, blur: 10 }, {}, true],
    ['camera that is tilted under a layer mask', { yaw: 25, pitch: -15 }, { tilt: true, ry: 40, rx: 10 }, true],
  ] as [string, object, object, boolean?][]).map(([name, camera, depth, masked]) => [name, () => {
    const leaf = symbol('leaf', [rectangle(0, 0, 20, 20, '#cc0000'), rectangle(20, 20, 20, 20, '#0000cc')]);
    const back = layer('back', [0, [rectangle(40, 40, 320, 220, '#ddeeff'), rectangle(60, 60, 60, 60, '#118833')]]), front = layer('front', [0, [instance(leaf, 120, 100, { depth: { ...defaultDepth, z: -90, ...depth } }), instance(leaf, 260, 120), rectangle(180, 200, 60, 40, '#ffaa00')]]);
    const hud = layer('hud', [0, [rectangle(5, 5, 60, 14, '#222222')]]);
    back.keys[0].spatial = { depth: { ...defaultDepth, z: 250 } };
    hud.detached = true;
    const shot = { ...layer('camera', [0, []]), cameraLayer: true as const };
    shot.keys[0].spatial = { camera: { ...defaultCamera, ...camera } };
    if (!masked) return project({ symbols: [leaf], layers: [back, front, hud, shot] });
    // The far layer shows through a window that sits at its own depth.
    const window = layer('window', [0, [{ ...rectangle(70, 50, 200, 170), kind: 'ellipse' as const }]]);
    window.keys[0].spatial = { depth: { ...defaultDepth, z: 250 } };
    return project({ symbols: [leaf], layers: [back, window, front, hud, shot], layerMasks: [{ maskLayerId: 'window', layerIds: ['back'] }] });
  }])),
};

test.each(Object.keys(cases))('%s look the same as in the animation export', async (name) => {
  const p = { ...cases[name](), schemaVersion: 82 } as never;
  const before = await openPage(exportHTML(p), 400, 300), after = await openPage(singlePage(await build(p)), 400, 300);
  if (process.env.SHOTS) for (const [n, s] of [['old', before], ['new', after]]) writeFileSync(`${process.env.SHOTS}/${name}-${n}.png`, Buffer.from(s, 'base64'));
  const { far, mean } = await difference(before, after);
  // The camera puts edges between pixels, where the two round differently.
  const camera = name.startsWith('camera');
  expect(far).toBeLessThan(camera ? 400 : 20);
  expect(mean).toBeLessThan(camera ? 1 : 0.3);
});
