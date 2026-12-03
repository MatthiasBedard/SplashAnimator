import {expect,test,type Page} from '@playwright/test';
import {newProject,type Project} from '../packages/document/src';
import {pcm16WavFixture} from './wav-fixture';
import {showAudioClipSection} from './audio-clip-section';

export function audioFadeFixture(stereo = false){
 const project=newProject();project.duration=24;project.fps=24;project.schemaVersion=71;project.audioMasterGain=.5;
 const channels = [Array(4000).fill(16384)];
 if (stereo) channels.push(Array(4000).fill(-8192));
 const bytes = pcm16WavFixture(channels);
 project.assets=[{id:'tone',path:'assets/audio/tone.wav',audio:{name:'Tone',format:'pcm16-wav',sampleRate:8000,channels:stereo ? 2 : 1,frames:4000}}];
 project.audioClips=[{id:'tone-clip',assetId:'tone',startFrame:3,offsetSamples:400,endSamples:2400,gain:.5,repeatCount:2}];
 return {project,bytes};
}

export async function trimAudioWaveform(page: Page, project: Project) {
 const dialog = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
 const open = async () => {
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
  await showAudioClipSection(page,'Trim & fades');
 };
 const show = dialog.getByRole('button', { name: 'Show source waveform for clip 1', exact: true });
 const waveform = dialog.getByRole('region', { name: 'Clip 1 source trim waveform', exact: true });
 const inPoint = waveform.getByRole('slider', { name: 'Clip 1 waveform in point', exact: true });
 const outPoint = waveform.getByRole('slider', { name: 'Clip 1 waveform out point', exact: true });
 const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1') ?? 'null')?.project as Project | undefined);
 const before = await read();
 const close = () => dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
 await open();
 await expect(show).toBeVisible();
 await show.click();
 await expect(inPoint).toHaveAttribute('aria-valuenow', '400');
 await expect(outPoint).toHaveAttribute('aria-valuenow', '2400');
 const stereo = project.assets[0].audio?.channels === 2;
 const wave = waveform.locator('[data-source-trim-samples]');
 const leftWave = wave.first(), rightWave = wave.nth(1);
 await expect(wave).toHaveCount(stereo ? 2 : 1, { timeout: 3000 });
 await expect(leftWave).toHaveAttribute('d', /^M0\.5,13\.00V23\.00/);
 if (stereo) {
  await expect(waveform.getByRole('img', { name: 'Stereo source waveform, left above right', exact: true })).toBeVisible();
  await expect(rightWave).toHaveAttribute('d', /^M0\.5,23\.00V28\.00/);
  await waveform.screenshot({ path: test.info().outputPath('stereo-source-waveform.png') });
 }
 const playTrim = waveform.getByRole('button', { name: 'Play trim', exact: true });
 await expect(playTrim).toBeVisible();
 const units = waveform.getByRole('combobox', { name: 'Time units', exact: true });
 const framesAt = (sample: number) => `${Number((sample / 8000 * project.fps).toFixed(6))} frames`;
 await expect(units).toHaveValue('seconds');
 const trimPositions = waveform.getByRole('group', { name: 'Source trim positions', exact: true });
 await expect(trimPositions).toContainText('In 0.05 s');
 await units.selectOption('frames');
 await expect(trimPositions).toContainText(`In ${framesAt(400)}`);
 await expect(trimPositions).toContainText(`Out ${framesAt(2400)}`);
 await expect(inPoint).toHaveAttribute('aria-valuetext', `Sample 400, ${framesAt(400)}`);
 await expect(outPoint).toHaveAttribute('aria-valuenow', '2400');
 const zoomIn = waveform.getByRole('button', { name: 'Zoom in', exact: true });
 await expect(zoomIn).toBeVisible();
 await zoomIn.click();
 const plotView = waveform.locator('[data-source-trim-plot]');
 await expect(plotView).toHaveAttribute('data-source-trim-range', '400:2400');
 const pan = waveform.getByRole('slider', { name: 'Source waveform scroll', exact: true });
 await expect(pan).toHaveAttribute('aria-valuetext', `${framesAt(400)} to ${framesAt(2400)}`);
 await units.selectOption('seconds');
 await expect(pan).toHaveAttribute('aria-valuetext', '0.05 s to 0.3 s');
 await expect(plotView).toHaveAttribute('data-source-trim-range', '400:2400');
 await zoomIn.click();
 await expect(plotView).toHaveAttribute('data-source-trim-range', '900:1900');
 await pan.press('Home');
 await expect(plotView).toHaveAttribute('data-source-trim-range', '0:1000');
 await pan.press('ArrowRight');
 await expect(plotView).toHaveAttribute('data-source-trim-range', '125:1125');
 await waveform.getByRole('button', { name: 'Center on Out', exact: true }).click();
 await expect(plotView).toHaveAttribute('data-source-trim-range', '1900:2900');
 await zoomIn.click();
 await expect(plotView).toHaveAttribute('data-source-trim-range', '2150:2650');
 for (const channel of stereo ? [leftWave, rightWave] : [leftWave]) {
  await expect.poll(async () => (await channel.getAttribute('d'))?.match(/M/g)?.length).toBe(500);
 }
 await waveform.getByRole('button', { name: 'Zoom out', exact: true }).click();
 await expect(plotView).toHaveAttribute('data-source-trim-range', '1900:2900');
 expect(await read()).toEqual(before);
 const zoomedPlot = (await plotView.boundingBox())!;
 const zoomedHandle = (await outPoint.boundingBox())!;
 await page.mouse.move(zoomedHandle.x + zoomedHandle.width / 2, zoomedHandle.y + zoomedHandle.height / 2);
 await page.mouse.down();
 await page.mouse.move(zoomedHandle.x + zoomedHandle.width / 2 + zoomedPlot.width / 4, zoomedHandle.y + zoomedHandle.height / 2, { steps: 4 });
 await page.mouse.up();
 const zoomedSample = Number(await outPoint.getAttribute('aria-valuenow'));
 expect(Math.abs(zoomedSample - 2650)).toBeLessThanOrEqual(2);
 await outPoint.press('End');
 await expect(plotView).toHaveAttribute('data-source-trim-range', '3000:4000');
 await expect(outPoint).toBeFocused();
 await dialog.getByLabel('Clip 1 out point samples', { exact: true }).fill('2400');
 await waveform.getByRole('button', { name: 'Center on Out', exact: true }).click();
 await waveform.getByRole('button', { name: 'Zoom out', exact: true }).click();
 await expect(plotView).toHaveAttribute('data-source-trim-range', '1400:3400');
 await waveform.getByRole('button', { name: 'Fit source', exact: true }).click();
 await expect(plotView).toHaveAttribute('data-source-trim-range', '0:4000');
 const plot = (await waveform.locator('[data-source-trim-plot]').boundingBox())!;
 const handle = (await outPoint.boundingBox())!;
 await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
 await page.mouse.down();
 await page.mouse.move(plot.x + plot.width + 10, handle.y + handle.height / 2, { steps: 4 });
 await page.mouse.up();
 await expect(dialog.getByLabel('Clip 1 out point samples', { exact: true })).toHaveValue('4000');
 await dialog.getByLabel('Clip 1 fade out samples', { exact: true }).fill('700');
 await expect(outPoint).toHaveAttribute('aria-valuemin', '1100');
 await outPoint.press('Home');
 await expect(dialog.getByLabel('Clip 1 out point samples', { exact: true })).toHaveValue('1100');
 await showAudioClipSection(page,'Mix & curves');
 await dialog.getByLabel('Clip 1 stereo balance', { exact: true }).fill('50');
 await showAudioClipSection(page,'Trim & fades');
 const recording = await page.evaluateHandle(() => {
  const Original = window.AudioContext;
  const contexts: AudioContext[] = [], sources: AudioBufferSourceNode[] = [];
  let holdResume = false;
  let releaseResume: (() => void) | undefined;
  window.AudioContext = class extends Original {
   constructor(options?: AudioContextOptions) {
    super(options);
    contexts.push(this);
   }
   override async resume() {
    await super.resume();
    if (holdResume) await new Promise<void>(resolve => { releaseResume = resolve; });
   }
   override createBufferSource() {
    const source = super.createBufferSource();
    sources.push(source);
    return source;
   }
  };
  return { contexts, sources, hold: () => { holdResume = true; }, ready: () => !!releaseResume,
   restore: () => { releaseResume?.(); window.AudioContext = Original; } };
 });
 try {
  await playTrim.click();
  await expect.poll(() => recording.evaluate(({ contexts, sources }) => ({
   states: contexts.map(context => context.state),
   buffers: sources.map(({ buffer, loop }) => buffer && ({
    sampleRate: buffer.sampleRate, length: buffer.length, loop,
    endpoints: Array.from({ length: buffer.numberOfChannels }, (_, i) => {
     const channel = buffer.getChannelData(i);
     return [channel[0], channel[channel.length - 1]];
    }),
   })),
  }))).toEqual({ states: ['closed'], buffers: [{ sampleRate: 8000, length: 700, loop: false,
   endpoints: [[.0625, 0], [stereo ? -.0625 : .125, 0]] }] });
  await recording.evaluate(test => test.hold());
  await playTrim.click();
  const stopTrim = waveform.getByRole('button', { name: 'Stop trim', exact: true });
  await expect.poll(() => recording.evaluate(test => test.ready())).toBe(true);
  await stopTrim.click();
  await expect(playTrim).toBeVisible();
  await expect.poll(() => recording.evaluate(({ contexts, sources }) => ({
   states: contexts.map(context => context.state), sources: sources.length,
  }))).toEqual({ states: ['closed', 'closed'], sources: 1 });
 } finally {
  await recording.evaluate(test => test.restore());
  await recording.dispose();
 }
 expect(await read()).toEqual(before);
 await close();
 await open();
 await expect(dialog.getByLabel('Clip 1 out point samples', { exact: true })).toHaveValue('2400');
 await show.click();
 await outPoint.press('End');
 await inPoint.press('End');
 await inPoint.press('Shift+ArrowLeft');
 await expect(dialog.getByLabel('Clip 1 offset samples', { exact: true })).toHaveValue('3989');
 await expect(inPoint).toBeFocused();
 const expected = structuredClone(project);
 Object.assign(expected.audioClips![0], { offsetSamples: 3989, endSamples: 4000 });
 await dialog.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
 await expect.poll(read).toEqual(expected);
 await close();
 const stage = page.getByLabel('Drawing stage', { exact: true });
 await stage.press('Control+z');
 await expect.poll(read).toEqual(project);
 await stage.press('Control+Shift+z');
 await expect.poll(read).toEqual(expected);
 return expected;
}

export async function applyAudioFadePreset(page:Page){
 const open=async()=>{await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();await showAudioClipSection(page,'Trim & fades');};
 await open();const dialog=page.getByRole('dialog',{name:'Edit audio clips',exact:true});
 const fadeIn=dialog.getByRole('button',{name:'Fade in across clip 1',exact:true}),fadeOut=dialog.getByRole('button',{name:'Fade out across clip 1',exact:true});
 await expect(fadeIn).toBeVisible();await fadeOut.click();await expect(dialog.getByLabel('Clip 1 fade out samples',{exact:true})).toHaveValue('2000');
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();await open();
 await expect(dialog.getByLabel('Clip 1 fade out samples',{exact:true})).toHaveValue('0');
 await dialog.getByLabel('Clip 1 out point samples',{exact:true}).fill('400');await fadeIn.click();
 await expect(dialog.getByRole('alert')).toContainText('at least two samples');await expect(dialog.getByLabel('Clip 1 fade in samples',{exact:true})).toHaveValue('0');
 await dialog.getByLabel('Clip 1 out point samples',{exact:true}).fill('2400');await fadeIn.press('Enter');await expect(fadeIn).toBeFocused();
 await expect(dialog.getByLabel('Clip 1 fade in samples',{exact:true})).toHaveValue('2000');await expect(dialog.getByLabel('Clip 1 fade in (seconds)',{exact:true})).toHaveValue('0.25');
 await dialog.getByLabel('Clip 1 fade out samples',{exact:true}).fill('100');
 await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
 const snapshot=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project),expected=await snapshot();
 expect(expected.audioClips[0]).toMatchObject({startFrame:3,offsetSamples:400,endSamples:2400,gain:.5,repeatCount:2,fadeInSamples:2000,fadeOutSamples:100});
 await page.getByLabel('Drawing stage',{exact:true}).press('Control+z');expect((await snapshot()).audioClips[0].fadeInSamples).toBeUndefined();
 await page.keyboard.press('Control+Shift+z');expect(await snapshot()).toEqual(expected);
 return expected;
}
