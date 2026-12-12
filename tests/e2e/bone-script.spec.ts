import { expect, test } from '@playwright/test';
import { newProject, type Vector } from '../../packages/document/src';
import { addChildBone, createArmature } from '../../packages/geometry/src/armature-edit';

function box(id: string, x: number): Vector {
  return { id, kind: 'rectangle', x, y: 40, width: 40, height: 20, rotation: 0, fill: '#3355cc', stroke: '#000000',
    strokeWidth: 0, drawingMode: 'object', points: [] };
}

test('frame scripts pose an armature with stage.getArmature in the script preview', async ({ page }) => {
  const project = newProject();
  project.width = 300; project.height = 200; project.duration = 4; project.fps = 10;
  project.layers[0].drawingMode = 'object';
  project.layers[0].keys[0].shapes = [box('A', 40), box('B', 120), box('C', 200)];
  const base = project.layers[0].id;
  const made = createArmature(project.layers, {
    head: { x: 50, y: 50 }, tail: { x: 140, y: 50 }, from: { layerId: base, shapeId: 'A' }, to: { layerId: base, shapeId: 'B' },
    frame: 0, duration: project.duration, ids: { layer: 'rig', armature: 'arm', bone: 'upper' }, name: 'Arm',
  });
  project.layers = addChildBone(made.layers, { layerId: 'rig', parent: 'upper', head: { x: 140, y: 50 }, tail: { x: 220, y: 50 },
    frame: 0, duration: project.duration, id: 'lower', pressed: 'B', to: { layerId: base, shapeId: 'C' } });
  project.frameScripts = [{ frame: 0, source: `
    const arm = stage!.getArmature("Arm")!;
    if (input.reach === true) arm.reach("Bone_2", { x: 140, y: 140 });
    if (input.reset === true) arm.reset();
    const tail = arm.tail("Bone_2");
    state.tail = [Math.round(tail.x), Math.round(tail.y)];
    state.bones = arm.bones.join(",");
    timeline.stop();
  ` }];
  await page.addInitScript(project => {
    if (window === window.top) localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved scripts…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preview saved scripts', exact: true });
  const control = (name: string) => dialog.getByRole('button', { name, exact: true });
  const status = dialog.getByRole('status');
  const shown = dialog.getByLabel('Script preview state');
  await dialog.getByLabel('Render detached artwork').check();
  await control('Prepare script preview').click();
  await expect(status).toHaveText('Ready. No scripts have run.');
  const send = async (input: object) => {
    await dialog.getByLabel('Script input JSON').fill(JSON.stringify(input));
    await control('Send input and step').click();
    await expect(status).toHaveText('Completed 1 script tick.');
  };
  await send({});
  await expect(shown).toContainText('"bones": "Bone_1,Bone_2"');
  await expect(shown).not.toContainText('$splashArmaturePoses');
  const before = await dialog.getByAltText('Script preview artwork').getAttribute('src');
  await send({ reach: true });
  await expect(shown).toContainText('$splashArmaturePoses');
  await expect(shown).toContainText(/"tail": \[\s*140,\s*140\s*\]/);
  await expect(dialog.getByAltText('Script preview artwork')).not.toHaveAttribute('src', before!);
  // The next tick keeps the scripted pose; reset() follows the timeline again.
  await send({});
  await expect(shown).toContainText(/"tail": \[\s*140,\s*140\s*\]/);
  await send({ reset: true });
  await expect(shown).not.toContainText('$splashArmaturePoses');
  await expect(shown).toContainText(/"tail": \[\s*220,\s*50\s*\]/);
});

test('script replay HTML shows scripted armature poses on the recorded ticks', async ({ page }) => {
  const { exportScriptReplayHTML } = await import('../../packages/export-web/src');
  const project = newProject();
  project.width = 300; project.height = 200; project.duration = 4; project.fps = 10;
  project.layers[0].drawingMode = 'object';
  project.layers[0].keys[0].shapes = [{ ...box('A', 40), fill: '#ff0000' }, box('B', 120)];
  const base = project.layers[0].id;
  project.layers = createArmature(project.layers, {
    head: { x: 50, y: 50 }, tail: { x: 140, y: 50 }, from: { layerId: base, shapeId: 'A' }, to: { layerId: base, shapeId: 'B' },
    frame: 0, duration: project.duration, ids: { layer: 'rig', armature: 'arm', bone: 'upper' }, name: 'Arm',
  }).layers;
  // Tick 1 turns the upper arm down by script; tick 2 keeps it; tick 3 goes back to the timeline.
  const html = exportScriptReplayHTML(project, [
    { frame: 0, tick: 0 },
    { frame: 1, tick: 1, armaturePoses: [['rig', 50, 50, [90]]] },
    { frame: 2, tick: 2 },
    { frame: 3, tick: 3, armaturePoses: [] },
  ], []);
  await page.setContent(html.replace('<script>', '<script>window.framesToRun=[];requestAnimationFrame=cb=>{window.framesToRun.push(cb);};'));
  await page.waitForFunction(() => ((window as Window & { framesToRun?: unknown[] }).framesToRun?.length ?? 0) > 0);
  const red = [255, 0, 0, 255], clear = [255, 255, 255, 255];
  // Along the bone at rest (75, 50); below the joint when turned down (50, 75).
  const expected = [[red, clear], [clear, red], [clear, red], [red, clear]];
  for (const [tick, pixels] of expected.entries()) {
    expect(await page.evaluate(time => {
      const host = window as Window & { framesToRun?: FrameRequestCallback[] };
      const draw = host.framesToRun?.shift();
      if (!draw) throw Error('Playback frame was not scheduled.');
      draw(time);
      const canvas = document.querySelector('canvas')!, ctx = canvas.getContext('2d')!;
      return [canvas.dataset.tick, ...[[75, 50], [50, 75]].map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data))];
    }, 1000 + 100 * tick)).toEqual([String(tick), ...pixels]);
  }
});
