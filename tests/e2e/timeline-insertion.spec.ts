import { createBasicMotionSpan } from '../../packages/animation/src/motion-spans';
import { expect, test, type Page } from './editor-test';
import { layerFrameCount, newLayer, newProject, setLayerFrameCount, symbolLayers, type Project } from '../../packages/document/src';
import { pcm16WavFixture } from '../wav-fixture';

async function openTimeline(page: Page, project: Project, bytes?: Uint8Array) {
  await page.addInitScript(({ project, audio }) => {
    if (window !== window.top) return;
    const folder = audio && 'C:/SplashTests/TimelineInsertion.spl';
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: folder ?? null, manifest: null }));
    if (audio) Reflect.set(window, '__TAURI_INTERNALS__', {
      metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: { request: { op: string } }) => {
        if (command === 'project_audio_read') return Uint8Array.from(audio).buffer;
        if (command === 'project_operation') return args?.request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, audio: bytes && [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  async function point(frame: number, row: number) {
    const bounds = (await timeline.boundingBox())!;
    return { x: bounds.x + frame * 18 + 9, y: bounds.y + 39 + row * 28 };
  }
  async function select(frame: number, row: number, endFrame = frame, endRow = row) {
    const start = await point(frame, row), end = await point(endFrame, endRow);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 3 });
    await page.mouse.up();
  }
  return { timeline, read, point, select };
}

function insertionFixture() {
  const project = newProject();
  project.duration = 12;
  project.schemaVersion = 72;
  const other = project.layers[0], long = newLayer('Long'), short = newLayer('Short');
  other.keys.push({ frame: 8, shapes: [] });
  long.keys.push({ frame: 7, shapes: [] });
  short.keys.push({ frame: 2, shapes: [] });
  setLayerFrameCount(short, 4, project.duration);
  project.layers.push(long, short);
  return project;
}

test('adding frames at a layer end preserves the other layers and their empty cells', async ({ page }) => {
  const project = insertionFixture();
  const { timeline, read, point, select } = await openTimeline(page, project);
  const lengths = async () => {
    const saved = await read();
    return saved.layers.map(layer => layerFrameCount(layer, saved.duration));
  };
  await select(3, 0, 3, 1);
  const tail = await point(3, 0);
  await page.mouse.click(tail.x, tail.y);
  await timeline.press('F5');
  await expect.poll(lengths).toEqual([12, 12, 5]);
  await select(11, 1);
  await timeline.press('F5');
  await expect.poll(lengths).toEqual([12, 13, 5]);
  await select(14, 0);
  await timeline.press('F5');
  await expect.poll(lengths).toEqual([12, 13, 15]);
  const colors = await timeline.evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext('2d')!;
    const pixel = (column: number, row: number) => [...context.getImageData(
      (column * 18 + 2) * devicePixelRatio, (27 + row * 28) * devicePixelRatio, 1, 1,
    ).data];
    return [pixel(14, 2), pixel(18, 2), pixel(14, 1), pixel(18, 1)];
  });
  expect(colors[0]).toEqual(colors[1]);
  expect(colors[2]).toEqual(colors[3]);
});

for (const command of ['F5', 'context menu', 'Insert menu'] as const) {
  test(`Insert Frame uses the selected width and first column via ${command}`, async ({page}) => {
    const project = insertionFixture();
    const { timeline, read, point, select } = await openTimeline(page, project);
    if (command === 'Insert menu') await select(3, 1, 1, 0);
    else await select(1, 0, 3, 1);
    if (command === 'F5') await timeline.press('F5');
    else if (command === 'context menu') {
      const cell = await point(2, 1);
      await page.mouse.click(cell.x, cell.y, { button: 'right' });
      await page.getByRole('menuitem', { name: 'Insert frame', exact: true }).click();
    } else {
      await page.getByRole('button', { name: 'Insert', exact: true }).click();
      await page.getByRole('button', { name: 'Frame F5', exact: true }).click();
    }
    const edited = await read();
    expect(edited.duration).toBe(15);
    expect(edited.layers.map(layer => layerFrameCount(layer, edited.duration))).toEqual([12, 15, 7]);
    expect(edited.layers.map(layer => layer.keys.filter(key => !key.endOfLayer).map(key => key.frame)))
      .toEqual([[0, 8], [0, 10], [0, 5]]);
    await timeline.press('Control+z');
    await expect.poll(read).toEqual(project);
    await timeline.press('Control+Shift+z');
    await expect.poll(read).toEqual(edited);
  });
}

for (const command of ['F6', 'Insert keyframe', 'Convert to keyframe'] as const) {
  test(`${command} keys every selected column on every selected layer`, async ({ page }) => {
    const project = insertionFixture();
    const short = project.layers[2];
    const shape = { id: 'art', kind: 'rectangle' as const, x: 5, y: 0, width: 10, height: 10,
      rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
    short.keys[0].shapes = [shape];
    short.keys[1].shapes = [{ ...shape, x: 25 }];
    project.frameLabels = [{ frame: 2, layerId: short.id, name: 'Change' }];
    const { timeline, read, point, select } = await openTimeline(page, project);
    await select(5, 1, 1, 0);
    if (command === 'F6') await timeline.press('F6');
    else {
      const cell = await point(3, 0);
      await page.mouse.click(cell.x, cell.y, { button: 'right' });
      await page.getByRole('menuitem', { name: command, exact: true }).click();
    }
    await expect(page.getByRole('alert')).toHaveCount(0);
    const result = await read();
    expect(result.layers[0]).toEqual(project.layers[0]);
    expect(result.duration).toBe(project.duration);
    expect(result.layers[1].keys.map(key => key.frame)).toEqual([0, 1, 2, 3, 4, 5, 7]);
    expect(result.layers[2].keys.filter(key => !key.endOfLayer).map(key => [key.frame, key.shapes[0].x]))
      .toEqual([[0, 5], [1, 5], [2, 25], [3, 25], [4, 25], [5, 25]]);
    expect(layerFrameCount(result.layers[2], result.duration)).toBe(6);
    expect(result.frameLabels).toEqual(project.frameLabels);
    await timeline.press('Control+z');
    await expect.poll(read).toEqual(project);
    await timeline.press('Control+Shift+z');
    await expect.poll(read).toEqual(result);
  });
}

for (const command of ['F5', 'F6', 'F7', 'context menu'] as const) {
  test(`timeline insertion with ${command} edits every selected row at the same frame`, async ({ page }) => {
    const project = insertionFixture();
    const { timeline, read, point, select } = await openTimeline(page, project);
    const outside = command === 'context menu';
    const at = outside ? 14 : 5;
    await select(at, 0, at, 1);
    if (outside) {
      const target = await point(at, 1);
      await page.mouse.click(target.x, target.y, { button: 'right' });
      await page.getByRole('menuitem', { name: 'Insert keyframe', exact: true }).click();
    } else {
      await timeline.press(command);
    }
    await expect.poll(async () => (await read()).layers.map(layer => layer.keys.filter(key => !key.endOfLayer).map(key => key.frame)))
      .toEqual(command === 'F5' ? [[0, 8], [0, 8], [0, 2]] : [[0, 8], [0, 7, at].sort((a, b) => a - b), [0, 2, at]]);
    const edited = await read();
    expect(edited.layers.map(layer => layerFrameCount(layer, edited.duration)))
      .toEqual(outside ? [12, 15, 15] : [12, command === 'F5' ? 13 : 12, 6]);
    await timeline.press('Control+z');
    await expect.poll(read).toEqual(project);
    await timeline.press('Control+Shift+z');
    await expect.poll(read).toEqual(edited);
  });
}

test('F5 moves annotations together across selected rows and protects a stationary label', async ({ page }) => {
  const project = insertionFixture();
  const [outside, long, short] = project.layers;
  long.keys.splice(1, 0, { frame: 3, shapes: [] });
  const owners = [{ frame: 2, layerId: short.id }, { frame: 3, layerId: long.id }];
  project.frameLabels = [...owners.map((owner, i) => ({ ...owner, name: 'Cue' + i })),
    { frame: 8, layerId: outside.id, name: 'Stationary' }];
  project.frameScripts = owners.map(owner => ({ ...owner, source: 'stop();' }));
  project.frameComments = owners.map(owner => ({ ...owner, text: 'Sound cue' }));

  const { timeline, read, select } = await openTimeline(page, project);
  await page.getByLabel('Selection layers', { exact: true }).selectOption('visible');
  await select(1, 0, 1, 1);
  await timeline.press('F5');
  const shifted = <T extends { frame: number; layerId?: string }>(entry: T) =>
    entry.layerId === outside.id ? entry : { ...entry, frame: entry.frame + 1 };
  await expect.poll(async () => (await read()).frameLabels).toEqual(project.frameLabels.map(shifted));
  const edited = await read();
  expect(edited.frameScripts).toEqual(project.frameScripts.map(shifted));
  expect(edited.frameComments).toEqual(project.frameComments.map(shifted));
  for (const entry of edited.frameLabels!) {
    expect(edited.layers.find(layer => layer.id === entry.layerId)?.keys.some(key => key.frame === entry.frame)).toBe(true);
  }
  await timeline.press('Control+z');
  await expect.poll(read).toEqual(project);
  await timeline.press('Control+Shift+z');
  await expect.poll(read).toEqual(edited);
  await timeline.press('Control+z');
  await select(1, 0);
  await timeline.press('F5');
  await expect(page.getByRole('alert')).toContainText('destination already has a frame label');
  expect(await read()).toEqual(project);
});

test('timeline insertion on selected symbol rows preserves the other row after saving', async ({ page }) => {
  const project = insertionFixture();
  project.symbols = [{
    id: 'symbol', name: 'Timeline sample', width: 30, height: 20,
    shapes: [{ id: 'art', kind: 'rectangle', x: 0, y: 0, width: 30, height: 20, rotation: 0,
      fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] }],
    timeline: { duration: 12, keys: [], layers: project.layers.slice(1) },
  }];
  project.layers = project.layers.slice(0, 1);
  const { timeline, read, select } = await openTimeline(page, project);
  await page.getByRole('option', { name: 'Library item Timeline sample', exact: true }).dblclick();
  await expect(page.getByRole('main', { name: 'Symbol editing workspace', exact: true })).toBeVisible();
  await select(12, 0, 12, 1);
  await timeline.press('F5');
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  const saved = await read();
  expect(saved.layers).toEqual(project.layers);
  const definition = saved.symbols![0];
  expect(definition.timeline!.duration).toBe(13);
  expect(symbolLayers(definition).map(layer => layerFrameCount(layer, 13))).toEqual([12, 13, 13]);
  await page.getByRole('option', { name: 'Library item Timeline sample', exact: true }).dblclick();
  await expect(page.getByRole('spinbutton', { name: 'Frames', exact: true })).toHaveValue('13');
  await select(13, 0, 15, 1);
  await timeline.press('F6');
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  const keyedSymbol = (await read()).symbols![0];
  expect(keyedSymbol.timeline!.duration).toBe(16);
  expect(symbolLayers(keyedSymbol).slice(1).map(layer => layer.keys.filter(key => key.frame >= 13).map(key => key.frame)))
    .toEqual([[13, 14, 15], [13, 14, 15]]);
});

/** Tween ranges of a saved symbol timeline. Reopening turns an older saved tween into a
 * live tween when it draws the same frames, so both kinds count. */
function tweenRanges(timeline: { motionSpans?: { start: number; end: number }[]; liveMotionSpans?: { start: number; end: number }[] }) {
  return [...timeline.motionSpans ?? [], ...timeline.liveMotionSpans ?? []].map(span => [span.start, span.end])
    .sort((a, b) => a[0] - b[0]);
}
function editedMovieTweenFixture() {
  const project = newProject();
  const layer = newLayer('Artwork');
  const shape = { id: 'dot', kind: 'rectangle' as const, x: 0, y: 0, width: 30, height: 20,
    rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  layer.keys = [{ frame: 0, shapes: [shape] }, { frame: 8, shapes: [{...shape, x: 80}] }];
  createBasicMotionSpan({layers: [layer], duration: 12}, [layer.id], 0, 8, 'linear');
  layer.motionSpans![0].autoRefresh = true;
  layer.keys[4].shapes[0].y = 35;
  project.symbols = [{id: 'clip', name: 'Edited tween', defaultPlayback: 'movie', width: 120,
    height: 80, shapes: [shape], timeline: {duration: 12, keys: layer.keys.slice(1), motionSpans: layer.motionSpans}}];
  return {project, layer};
}

test('dragging a Movie Clip tween endpoint preserves edited in-between artwork after reopening', async ({page}) => {
  const {project, layer} = editedMovieTweenFixture();
  const {timeline, read, point, select} = await openTimeline(page, project);
  const openClip = () => page.getByRole('option', {name: 'Library item Edited tween', exact: true}).dblclick();
  const save = () => page.getByRole('button', {name: 'Save and return to scene', exact: true}).click();
  const drag = async (from: number, to: number) => {
    await select(from, 0);
    const a = await point(from, 0), b = await point(to, 0);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, {steps: 5});
    await page.mouse.up();
    await expect(page.getByRole('alert')).toHaveCount(0);
  };
  await openClip();
  await drag(8, 9);
  await timeline.press('Control+z');
  await timeline.press('Control+Shift+z');
  await save();
  let saved = (await read()).symbols![0].timeline!;
  expect(tweenRanges(saved)).toEqual([[0, 4], [4, 9]]);
  expect(saved.keys.find(key => key.frame === 4)?.shapes).toEqual(layer.keys[4].shapes);
  await openClip();
  await drag(4, 5);
  await save();
  saved = (await read()).symbols![0].timeline!;
  expect(tweenRanges(saved)).toEqual([[0, 5], [5, 9]]);
  expect(saved.keys.find(key => key.frame === 5)?.shapes).toEqual(layer.keys[4].shapes);
  expect(saved.keys.find(key => key.frame === 9)?.shapes).toEqual(layer.keys[8].shapes);
  await openClip();
  await select(7, 0);
  await timeline.press('F6');
  await drag(5, 7);
  await timeline.press('Control+z');
  await timeline.press('Control+Shift+z');
  await save();
  saved = (await read()).symbols![0].timeline!;
  expect(tweenRanges(saved)).toEqual([[0, 7], [7, 9]]);
  expect(saved.keys.find(key => key.frame === 7)?.shapes).toEqual(layer.keys[4].shapes);
  expect(saved.keys.find(key => key.frame === 8)?.shapes[0].y).toBeCloseTo(17.5);
});

test('Insert blank keyframe in a Movie Clip tween holds until the next edited pose', async ({page}) => {
  const { project, layer } = editedMovieTweenFixture();
  const { point, read } = await openTimeline(page, project);
  const item = page.getByRole('option', {name:'Library item Edited tween', exact:true});
  await item.dblclick();
  const cell = await point(2, 0);
  await page.mouse.click(cell.x, cell.y, {button:'right'});
  await page.getByRole('menuitem', {name:'Insert blank keyframe', exact:true}).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', {name:'Save and return to scene', exact:true}).click();
  const saved = await read(), keys = saved.symbols![0].timeline!.keys;
  expect(keys.find(key => key.frame === 1)).toEqual(layer.keys[1]);
  expect(keys.find(key => key.frame === 2)?.shapes).toEqual([]);
  expect(keys.some(key => key.frame === 3)).toBe(false);
  expect(keys.find(key => key.frame === 4)).toEqual(layer.keys[4]);
  expect(saved.layers).toEqual(project.layers);
  await item.dblclick();
  await expect(page.getByRole('main', {name:'Symbol editing workspace', exact:true})).toBeVisible();
});

test('range F6 keeps consecutive Movie Clip tween keys through redo and save', async ({page}) => {
  const { project } = editedMovieTweenFixture();
  const { timeline, read, select } = await openTimeline(page, project);
  await page.getByRole('option', {name: 'Library item Edited tween', exact: true}).dblclick();
  await select(2, 0, 6, 0);
  await timeline.press('F6');
  await timeline.press('Control+z');
  await timeline.press('Control+Shift+z');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', {name:'Save and return to scene', exact:true}).click();
  const saved = (await read()).symbols![0].timeline!;
  expect(tweenRanges(saved)).toEqual(
    [[0, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 8]]);
});

test('F6 and Insert keyframe preserve edited Movie Clip tween poses across reopening', async ({page}) => {
  const { project, layer } = editedMovieTweenFixture();
  const { timeline, read, point, select } = await openTimeline(page, project);
  const open = () => page.getByRole('option', {name: 'Library item Edited tween', exact: true}).dblclick();
  const save = () => page.getByRole('button', {name: 'Save and return to scene', exact: true}).click();
  await open();
  await select(4, 0);
  await timeline.press('F6');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await timeline.press('Control+z');
  await timeline.press('Control+Shift+z');
  await save();
  const first = (await read()).symbols![0].timeline!;
  expect(tweenRanges(first)).toEqual([[0, 4], [4, 8]]);
  expect(first.keys[3].shapes).toEqual(layer.keys[4].shapes);
  await open();
  const cell = await point(6, 0);
  await page.mouse.click(cell.x, cell.y, {button:'right'});
  await page.getByRole('menuitem', {name:'Insert keyframe', exact:true}).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await save();
  const saved = await read();
  expect(tweenRanges(saved.symbols![0].timeline!)).toEqual([[0, 4], [4, 6], [6, 8]]);
  expect(saved.symbols![0].timeline!.keys).toEqual(first.keys);
  expect(saved.layers).toEqual(project.layers);
});

for (const operation of ['insert frames', 'insert beyond the end', 'insert keyframes', 'convert to keyframes', 'insert blank key', 'delete frames',
  'remove keyframes', 'cut and paste into empty time', 'copy and paste into empty time', 'move keyframe', 'move keyframe onto occupied key'] as const) {
  test(`scene and symbol parity for ${operation}`, async ({page}) => {
    const project = insertionFixture();
    const [base, , short] = project.layers;
    const art = { id: 'paint', kind: 'rectangle' as const, x: 0, y: 0, width: 30, height: 20,
      rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
    base.keys[0].shapes = [art];
    short.keys[1].shapes = [{ ...art, id: 'accent', x: 25 }];
    if (operation === 'move keyframe onto occupied key') short.keys[0].shapes = [{ ...art, id: 'original' }];
    project.symbols = [{ id: 'clip', name: 'Parity clip', defaultPlayback: 'movie', width: 30, height: 20,
      shapes: structuredClone(base.keys[0].shapes), timeline: { duration: project.duration,
        keys: structuredClone(base.keys.slice(1)), layers: structuredClone(project.layers.slice(1)) } }];
    const graphic = structuredClone(project.symbols[0]);
    delete graphic.defaultPlayback;
    project.symbols.push({ ...graphic, id: 'graphic', name: 'Parity graphic' });
    const {timeline, point, select, read} = await openTimeline(page, project);
    const command = async (frame: number, name: string) => {
      const p = await point(frame, 0);
      await page.mouse.click(p.x, p.y, {button: 'right'});
      await page.getByRole('menuitem', {name, exact: true}).click();
    };
    const edit = async () => {
      switch (operation) {
        case 'insert beyond the end':
          await select(14, 0);
          await timeline.press('F5');
          break;
        case 'insert frames':
        case 'insert keyframes':
        case 'convert to keyframes':
        case 'delete frames':
        case 'remove keyframes':
          await select(1, 0, 3, 1);
          if (operation === 'convert to keyframes') await command(2, 'Convert to keyframe');
          else await timeline.press(operation === 'insert frames' ? 'F5' : operation === 'insert keyframes' ? 'F6' :
            operation === 'delete frames' ? 'Shift+F5' : 'Shift+F6');
          break;
        case 'insert blank key':
          await select(3, 0);
          await timeline.press('F7');
          break;
        case 'cut and paste into empty time':
        case 'copy and paste into empty time':
          await command(2, operation === 'cut and paste into empty time' ? 'Cut frames' : 'Copy frames');
          await command(14, 'Paste frames');
          break;
        case 'move keyframe':
        case 'move keyframe onto occupied key': {
          const occupied = operation === 'move keyframe onto occupied key';
          await select(2, 0, occupied ? 2 : 3, 0);
          const start = await point(2, 0), end = await point(occupied ? 0 : 6, 0);
          await page.mouse.move(start.x, start.y);
          await page.mouse.down();
          await page.mouse.move(end.x, end.y, { steps: 5 });
          await page.mouse.up();
          break;
        }
      }
      await expect(page.getByRole('alert')).toHaveCount(0);
      await timeline.press('Control+z');
      await timeline.press('Control+Shift+z');
    };
    await edit();
    const scene = await read();
    expect(scene.layers).not.toEqual(project.layers);
    if (operation === 'move keyframe onto occupied key') {
      const moved = scene.layers.find(layer => layer.id === short.id)!;
      expect(moved.keys[0].shapes).toEqual(short.keys[1].shapes);
      expect(moved.keys.some(key => key.frame === 2)).toBe(false);
    }
    for (const definition of project.symbols) {
      const item = page.getByRole('option', {name: 'Library item ' + definition.name, exact: true});
      await item.dblclick();
      await expect(page.getByRole('main', {name: 'Symbol editing workspace', exact: true})).toBeVisible();
      await edit();
      await page.getByRole('button', {name: 'Save and return to scene', exact: true}).click();
      const saved = await read(), clip = saved.symbols!.find(symbol => symbol.id === definition.id)!;
      expect(saved.layers).toEqual(scene.layers);
      expect(clip.timeline!.duration).toBe(scene.duration);
      // Pasting allocates fresh artwork identities independently in each timeline.
      const poses = (layers: Project['layers']) => layers.map(layer => layer.keys.map(key => ({
        ...key, shapes: key.shapes.map(shape => ({ ...shape, id: undefined })),
      })));
      if (operation.includes('paste')) expect(poses(symbolLayers(clip))).toEqual(poses(scene.layers));
      else expect(symbolLayers(clip).map(layer => layer.keys)).toEqual(scene.layers.map(layer => layer.keys));
    }
  });
}

test('the waveform on a layer ends at the next key and extends when that key is removed', async ({ page }) => {
  const project = newProject();
  project.duration = 12;
  project.fps = 10;
  project.schemaVersion = 75;
  const layer = project.layers[0];
  layer.keys.push({ frame: 3, shapes: [] });
  project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav', audio: {
    name: 'Tone', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 1600,
  } }];
  project.audioClips = [{ id: 'cue', assetId: 'tone', layerId: layer.id, startFrame: 0, offsetSamples: 0,
    gain: 1, repeatCount: 4, startMode: 'event' }];
  const bytes = pcm16WavFixture([Array<number>(1600).fill(8192)]);
  const { timeline, read, select } = await openTimeline(page, project, bytes);
  const waves = page.locator('[data-layer-audio-state]');
  const row = waves.locator('[data-layer-audio]');
  const samples = row.locator('[data-layer-audio-samples]');
  const lastPixel = async () => {
    const path = await samples.getAttribute('d') ?? '';
    return Array.from(path.matchAll(/M([\d.]+),/g), match => Number(match[1])).at(-1);
  };
  await expect(waves).toHaveAttribute('data-layer-audio-state', 'ready');
  await expect.poll(lastPixel).toBe(53.5);
  await expect(row.locator('.bounds')).toHaveAttribute('d', 'M0,2H54V26H0Z');
  await expect(row.locator('[data-layer-audio-repeat-marks]')).toHaveAttribute('d', 'M36,0v1');
  await select(3, 0);
  await timeline.press('Shift+F6');
  await expect.poll(lastPixel).toBe(143.5);
  expect((await read()).audioClips).toEqual(project.audioClips);
  await timeline.press('Control+z');
  await expect.poll(lastPixel).toBe(53.5);
});

test('an Event stop beyond its key exposure updates a later Start waveform on another row', async ({ page }) => {
  const project = newProject();
  project.schemaVersion = 75;
  project.fps = 10;
  project.duration = 12;
  const eventLayer = project.layers[0], startLayer = newLayer('Start cue');
  eventLayer.keys.push({ frame: 2, shapes: [] });
  startLayer.keys.push({ frame: 5, shapes: [] });
  project.layers.push(startLayer);
  project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav', audio: {
    name: 'Tone', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 8000,
  } }];
  const tone = { assetId: 'tone', offsetSamples: 0, gain: 1 };
  project.audioClips = [
    { ...tone, id: 'event', layerId: eventLayer.id, startFrame: 0, startMode: 'event' },
    { ...tone, id: 'start', layerId: startLayer.id, startFrame: 5, startMode: 'if-idle' },
  ];
  const bytes = pcm16WavFixture([Array<number>(8000).fill(8192)]);
  const { timeline, read, point } = await openTimeline(page, project, bytes);
  const waves = page.locator('[data-layer-audio-state]');
  const samples = waves.locator(`[data-layer-audio="${startLayer.id}"] [data-layer-audio-samples]`);
  const eventSamples = waves.locator(`[data-layer-audio="${eventLayer.id}"] [data-layer-audio-samples]`);
  const expectedWave = (first: number, end: number) =>
    Array.from({ length: (end - first) * 18 }, (_, x) => `M${first * 18 + x + .5},18.00V23.00`).join('');
  await expect(waves).toHaveAttribute('data-layer-audio-state', 'ready');
  await expect(eventSamples).toHaveAttribute('d', expectedWave(0, 2));
  await expect(samples).toHaveAttribute('d', '');
  const stop = await point(4, 1);
  await page.mouse.click(stop.x, stop.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Audio', exact: true }).press('ArrowRight');
  await page.getByRole('menuitem', { name: 'Stop audio clip here: Tone', exact: true }).click();
  await expect.poll(async () => (await read()).audioClips?.[0].playbackFrames).toBe(4);
  await expect(samples).toHaveAttribute('d', expectedWave(5, 12));
  await expect(eventSamples).toHaveAttribute('d', expectedWave(0, 2));
  await timeline.press('Control+z');
  await expect.poll(read).toEqual(project);
  await expect(waves).toHaveAttribute('data-layer-audio-state', 'ready');
  await expect(samples).toHaveAttribute('d', '');
  await timeline.press('Control+Shift+z');
  await expect(samples).toHaveAttribute('d', expectedWave(5, 12));
});
