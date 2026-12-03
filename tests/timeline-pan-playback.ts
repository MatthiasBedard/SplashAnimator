import { showAudioClipSection } from './audio-clip-section';
import {expect,type Page} from '@playwright/test';
import {newProject,type Project} from '../packages/document/src';
import {pcm16WavFixture} from './wav-fixture';

export function timelinePanFixture(){
 const project=newProject();project.duration=40;project.fps=20;project.schemaVersion=71;project.audioMasterGain=.5;
 const bytes=pcm16WavFixture([Array(48000).fill(16384)],48000);
 project.assets=[{id:'pan-tone',path:'assets/audio/pan.wav',audio:{name:'Mono pan tone',format:'pcm16-wav',sampleRate:48000,channels:1,frames:48000}}];
 project.audioClips=[{id:'pan-clip',assetId:'pan-tone',layerId:project.layers[0].id,startFrame:3,offsetSamples:2400,endSamples:26400,gain:.5,loopToEnd:true,balanceEnvelope:[{sample:0,balance:-1},{sample:23999,balance:1}]}];
 return {project,bytes};
}

export function stereoChannelPresetFixture() {
 const { project } = timelinePanFixture();
 Object.assign(project.assets[0].audio!, { name: 'Stereo pan tone', channels: 2 });
 const bytes = pcm16WavFixture([Array(48000).fill(16384), Array(48000).fill(-8192)], 48000);
 return { project, bytes };
}

export async function applyChannelPreset(page: Page, original: Project, balance: -1 | 0 | 1) {
 const recovery = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1') ?? 'null')?.project as Project | undefined);
 const before = await recovery();
 await page.getByRole('button', { name: 'Control', exact: true }).click();
 await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
 await showAudioClipSection(page, 'Mix & curves');
 const dialog = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
 const preset = dialog.getByRole('combobox', { name: 'Clip 1 channel preset', exact: true });
 await expect(preset).toBeVisible();
 const option = balance === -1 ? 'Left only' : balance === 1 ? 'Right only' : 'Centered';
 await preset.selectOption({ label: option });
 await expect(dialog.getByLabel('Clip 1 stereo balance', { exact: true })).toHaveValue(String(balance * 100));
 await expect(dialog.getByLabel('Clip 1 balance point 1 sample', { exact: true })).toHaveCount(0);
 expect(await recovery()).toEqual(before);
 await dialog.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
 await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
 const expected = structuredClone(original);
 const clip = expected.audioClips![0];
 delete clip.balanceEnvelope;
 if (balance === 0) delete clip.balance;
 else clip.balance = balance;
 await expect.poll(recovery).toEqual(expected);
 return expected;
}

/** Inspect the actual source buffer scheduled by normal timeline playback, not a mixer helper. */
export async function verifyTimelinePanPlayback(page:Page){
 await page.evaluate(()=>{
  const Base=window.AudioContext,contexts:AudioContext[]=[],sources:AudioBufferSourceNode[]=[];
  Reflect.set(window,'timelinePanContexts',contexts);Reflect.set(window,'timelinePanSources',sources);
  window.AudioContext=class extends Base{
   constructor(options?:AudioContextOptions){super({...options,sampleRate:48000});contexts.push(this);}
   override createBufferSource(){const source=super.createBufferSource();sources.push(source);return source;}
  };
 });
 await page.getByRole('button',{name:'Play animation',exact:true}).click();
 await expect(page.getByRole('button',{name:'Stop playback',exact:true})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'timelinePanSources') as AudioBufferSourceNode[]).length)).toBe(1);
 const result=await page.evaluate(()=>{
  const source=(Reflect.get(window,'timelinePanSources') as AudioBufferSourceNode[])[0],buffer=source.buffer!;
  let maxError=0;
  for(let channel=0;channel<buffer.numberOfChannels;channel++){
   const samples=buffer.getChannelData(channel);
   for(let i=0;i<samples.length;i++){
    const balance=-1+2*((i-7200)%24000)/23999;
    const expected=i<7200?0:.125*(channel===0?Math.min(1,1-balance):Math.min(1,1+balance));
    maxError=Math.max(maxError,Math.abs(samples[i]-expected));
   }
  }
  return {channels:buffer.numberOfChannels,frames:buffer.length,rate:buffer.sampleRate,loop:source.loop,maxError};
 });
 expect(result).toMatchObject({channels:2,frames:96000,rate:48000,loop:true});expect(result.maxError).toBeLessThan(1e-7);
 await page.getByRole('button',{name:'Stop playback',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'timelinePanContexts') as AudioContext[]).map(context=>context.state))).toEqual(['closed']);

 const timeline = page.getByLabel('Timeline frames', { exact: true });
 await timeline.click({ position: { x: 5 * 18 + 8, y: 40 } });
 await timeline.click({ position: { x: 8 * 18 + 8, y: 40 }, modifiers: ['Shift'] });
 await page.getByRole('button', { name: 'Control', exact: true }).click();
 await page.getByRole('button', { name: 'Loop selected frames with audio', exact: true }).click();
 await expect(page.getByRole('button', { name: 'Stop playback', exact: true })).toBeVisible();
 await expect.poll(() => page.evaluate(() => (Reflect.get(window, 'timelinePanSources') as AudioBufferSourceNode[]).length)).toBe(2);
 const selected = await page.evaluate(() => {
  const [full, range] = Reflect.get(window, 'timelinePanSources') as AudioBufferSourceNode[];
  const audio = range.buffer!;
  const sameSamples = Array.from({ length: audio.numberOfChannels }, (_, channel) =>
    audio.getChannelData(channel).every((value, sample) => value === full.buffer!.getChannelData(channel)[12000 + sample]),
  ).every(Boolean);
  return { frames: audio.length, channels: audio.numberOfChannels, loop: range.loop, sameSamples };
 });
 expect(selected).toEqual({ frames: 9600, channels: 2, loop: true, sameSamples: true });
 const control = page.getByRole('button', { name: 'Control', exact: true });
 const contextState = () => page.evaluate(() =>
  (Reflect.get(window, 'timelinePanContexts') as AudioContext[]).at(-1)!.state);
 await control.click();
 await page.getByRole('button', { name: 'Pause timeline playback', exact: true }).click();
 await expect.poll(contextState).toBe('suspended');
 const paused = await page.evaluate(async () => {
  const context = (Reflect.get(window, 'timelinePanContexts') as AudioContext[]).at(-1)!;
  const waveform = document.querySelector('[aria-label="Audio waveform timeline position"]')!;
  const position = () => ({ time: context.currentTime, frame: waveform.getAttribute('aria-valuenow') });
  const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  await nextFrame();
  const before = position();
  await nextFrame();
  await nextFrame();
  return { before, after: position() };
 });
 expect(paused.after).toEqual(paused.before);
 await control.click();
 await page.getByRole('button', { name: 'Resume timeline playback', exact: true }).click();
 await expect.poll(contextState).toBe('running');
 await expect.poll(() => page.evaluate(() =>
  (Reflect.get(window, 'timelinePanContexts') as AudioContext[]).at(-1)!.currentTime))
  .toBeGreaterThan(paused.before.time);
 expect(await page.evaluate(() => (Reflect.get(window, 'timelinePanSources') as AudioBufferSourceNode[]).length)).toBe(2);
 await page.getByRole('button', { name: 'Stop playback', exact: true }).click();
 await expect(page.getByRole('slider', { name: 'Audio waveform timeline position' })).toHaveAttribute('aria-valuenow', '9');
 await expect.poll(() => page.evaluate(() => (Reflect.get(window, 'timelinePanContexts') as AudioContext[]).map(context => context.state)))
  .toEqual(['closed', 'closed']);
}
