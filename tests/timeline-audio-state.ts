import { openTimelineAudioMenu } from './timeline-audio-menu';
import { showAudioClipSection } from './audio-clip-section';
import {expect,test,type Page} from '@playwright/test';
import {newLayer,newProject,setAudioClips,type Project} from '../packages/document/src';
import {pcm16WavFixture} from './wav-fixture';
import {audioFadeFixture} from './audio-fade-preset';

export function largeDistinctAudioFixture(name = 'Distinct Audio') {
  const project = newProject(name);
  project.fps = 20;
  project.duration = 1920;
  const starts = (row: number) => Math.floor(row / 12) * 240;
  const level = (row: number) => 1024 + row * 64;
  project.layers = Array.from({ length: 96 }, (_, row) => {
    const layer = newLayer(`Sound layer ${row + 1}`);
    if (starts(row)) layer.keys.push({ frame: starts(row), shapes: [] });
    return layer;
  });
  project.assets = project.layers.map((_, row) => ({
    id: `audio-${row}`, path: `assets/audio/tone-${row}.wav`,
    audio: { name: `Tone ${row + 1}`, format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 400 },
  }));
  setAudioClips(project, project.layers.flatMap((layer, row) => Array.from({ length: 8 }, (_, clip) => ({
    id: `clip-${row}-${clip}`, layerId: layer.id, assetId: project.assets[row].id, startFrame: starts(row) + clip * 6,
    offsetSamples: 0, gain: .125,
  }))));
  return { project, level, lateFrame: starts(95) };
}

export function unavailableLayerAudioFixture() {
 const project = newProject();
 project.duration = 24;
 project.layers[0].name = 'Unavailable audio';
 project.layers.push(newLayer('Healthy audio'));
 const sources = [
  { id: 'missing', path: 'assets/audio/missing.wav', name: 'Second tone', bytes: pcm16WavFixture([Array(4000).fill(-4096)]) },
  { id: 'healthy', path: 'assets/audio/healthy.wav', name: 'First tone', bytes: pcm16WavFixture([Array(4000).fill(8192)]) },
 ];
 project.assets = sources.map(({ id, path, name }) => ({ id, path, audio: { name, format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 4000 } }));
 project.audioClips = sources.map(({ id }, i) => ({ id: 'clip-' + id, assetId: id, layerId: project.layers[i].id,
  startFrame: i === 0 ? 6 : 0, offsetSamples: 0, gain: 1 }));
 return { project, sources };
}

export async function prepareRangeBeforeMissingAudio(page: Page) {
 await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state', 'error');
 await page.getByRole('button', { name: 'Control', exact: true }).click();
 await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
 const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
 const last = dialog.getByLabel('Audio range last frame');
 await dialog.getByLabel('Use project folder WAV files').check();
 await last.fill('7');
 await dialog.getByRole('button', { name: 'Prepare audio', exact: true }).click();
 await expect(dialog.getByRole('alert')).toBeVisible();
 await last.fill('6');
 await dialog.getByRole('button', { name: 'Prepare audio', exact: true }).click();
 await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 return dialog;
}

export async function prepareRangeWithManualWav(page: Page, bytes: Uint8Array) {
 const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
 const first = dialog.getByLabel('Audio range first frame');
 const last = dialog.getByLabel('Audio range last frame');
 const prepare = dialog.getByRole('button', { name: 'Prepare audio', exact: true });
 await dialog.getByLabel('Use project folder WAV files').uncheck();
 await last.fill('24');
 await expect(prepare).toBeDisabled();
 await first.fill('19');
 await expect(prepare).toBeEnabled();
 await prepare.click();
 await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 await first.fill('1');
 await last.fill('6');
 await prepare.click();
 await expect(dialog.getByRole('alert')).toContainText('Select WAV for assets/audio/healthy.wav');
 await dialog.getByLabel('WAV for assets/audio/healthy.wav', { exact: true }).setInputFiles({
  name: 'healthy.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
 });
 await prepare.click();
 await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 return dialog;
}

export async function verifyPartialLayerWaveforms(page: Page, project: Project, restore: () => Promise<void>) {
 const waves = page.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
 const [missing, healthy] = project.layers.map(layer => waves.locator(`[data-layer-audio="${layer.id}"]`));
 const samples = (row: typeof missing) => row.locator('[data-layer-audio-samples]');
 await expect(waves).toHaveAttribute('data-layer-audio-state', 'partial');
 await expect(missing.getByText('Audio unavailable', { exact: true })).toBeVisible();
 await expect(healthy.getByText('Audio unavailable', { exact: true })).toHaveCount(0);
 await expect(samples(missing)).toHaveAttribute('d', '');
 await expect(samples(healthy)).toHaveAttribute('d', /^M0\.5,18\.00V23\.00/);
 const healthyPath = await samples(healthy).getAttribute('d');
 const scene = page.locator('[data-waveform-state]');
 await expect(scene).toHaveAttribute('data-waveform-state', 'error');
 const timeline = page.getByLabel('Timeline frames', { exact: true });
 await openTimelineAudioMenu(timeline, { x: 6 * 18 + 8, y: 65 });
 await page.getByRole('menuitem', { name: 'Mute audio clip: Second tone', exact: true }).press('Enter');
 await expect(waves).toHaveAttribute('data-layer-audio-state', 'ready');
 await expect(scene).toHaveAttribute('data-waveform-state', 'ready');
 await expect(scene.locator('[data-waveform-samples]')).toHaveAttribute('d', /^M0\.5,18\.00V23\.00/);
 await expect(missing).toHaveAttribute('aria-label', /Second tone \[muted\]/);
 await expect(samples(missing)).toHaveAttribute('d', '');
 await expect(samples(healthy)).toHaveAttribute('d', healthyPath!);
 const faded = scene.locator('[data-silent-audio-spans]');
 const enabled = scene.locator('[data-enabled-audio-spans]');
 const highlighted = scene.locator('[data-current-silent-audio-spans]');
 await expect(faded).toHaveAttribute('d', 'M108,2H324V44H108Z');
 await expect(faded).toHaveCSS('stroke-dasharray', /4px.*3px/);
 await expect(enabled).toHaveAttribute('d', 'M0,2H216V44H0Z');
 await expect(enabled).toHaveCSS('stroke-dasharray', 'none');
 await expect(highlighted).toHaveAttribute('d', 'M108,2H324V44H108Z');
 await timeline.press('Home');
 await expect(highlighted).toHaveAttribute('d', '');
 await expect(faded).toHaveAttribute('d', 'M108,2H324V44H108Z');
 await scene.screenshot({ path: test.info().outputPath('muted-scene-outline.png') });
 await timeline.press('Control+z');
 await expect(faded).toHaveAttribute('d', '');
 await expect(waves).toHaveAttribute('data-layer-audio-state', 'partial');
 await expect(scene).toHaveAttribute('data-waveform-state', 'error');
 await restore();
 await page.getByRole('button', { name: 'Refresh audio waveform', exact: true }).click();
 await expect(waves).toHaveAttribute('data-layer-audio-state', 'ready');
 await expect(missing.getByText('Audio unavailable', { exact: true })).toHaveCount(0);
 await expect(samples(healthy)).toHaveAttribute('d', healthyPath!);
 await expect(samples(missing)).toHaveAttribute('d', /^M108\.5,23\.00V25\.50/);
 await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state', 'ready');
}

export function timelineMixControlFixture() {
 const { project, bytes } = audioFadeFixture();
 const clip = project.audioClips![0];
 clip.layerId = project.layers[0].id;
 project.audioClips!.push({ id: 'second', assetId: clip.assetId, startFrame: 6, offsetSamples: 400, endSamples: 2400, gain: 1 });
 return { project, bytes };
}

export async function toggleTimelineClipMix(page: Page, project: Project,
 verifyMix?: (first: boolean, second: boolean) => Promise<void>) {
 const timeline = page.getByLabel('Timeline frames', { exact: true });
 const waveform = page.getByRole('slider', { name: 'Audio waveform timeline position', exact: true });
 const description = page.getByLabel('Visible audio clips at current frame');
 const layerAudio = page.locator(`[data-layer-audio="${project.layers[0].id}"]`);
 const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1') ?? 'null')?.project as Project | undefined);
 const rowMenu = async (name: string) => {
  await openTimelineAudioMenu(timeline, { x: 6 * 18 + 8, y: 40 });
  await page.getByRole('menuitem', { name: `${name}: Tone`, exact: true }).press('Enter', { timeout: 5000 });
  await expect(timeline).toBeFocused();
 };
 const mixMenu = async (name: string) => {
  await openTimelineAudioMenu(waveform);
  await page.getByRole('menuitem', { name: `${name}: Tone (clip 1)`, exact: true }).press('Enter');
  await expect(waveform).toBeFocused();
 };
 const [first, second] = project.audioClips!;
 const withFirst = (patch: { muted?: true; solo?: true }) => ({ ...project, audioClips: [{ ...first, ...patch }, second] });
 await rowMenu('Mute audio clip');
 await expect.poll(read).toEqual(withFirst({ muted: true }));
 await expect(description).toHaveAttribute('title', /Layer 1\) \[muted\]/);
 await expect(layerAudio).toHaveAttribute('aria-label', /Tone \[muted\]/);
 await expect(layerAudio.locator('[data-layer-audio-silent]')).not.toHaveAttribute('d', '');
 await verifyMix?.(false, true);
 await mixMenu('Solo audio clip');
 await expect.poll(read).toEqual(withFirst({ muted: true, solo: true }));
 await expect(description).toHaveAttribute('title', /excluded by Solo/);
 await expect(page.locator('[data-current-enabled-audio-spans]')).toHaveAttribute('d', '');
 await verifyMix?.(false, false);
 await rowMenu('Unmute audio clip');
 const isolated = withFirst({ solo: true });
 await expect.poll(read).toEqual(isolated);
 await expect(description).not.toHaveAttribute('title', /\[muted\]/);
 await expect(layerAudio.locator('[data-layer-audio-silent]')).toHaveAttribute('d', '');
 await expect(page.locator('[data-current-enabled-audio-spans]')).not.toHaveAttribute('d', '');
 await verifyMix?.(true, false);
 await mixMenu('Clear solo for audio clip');
 await expect.poll(read).toEqual(project);
 await verifyMix?.(true, true);
 await waveform.press('Control+z');
 await expect.poll(read).toEqual(isolated);
 await waveform.press('Control+Shift+z');
 await expect.poll(read).toEqual(project);
 await waveform.press('Control+z');
 await expect.poll(read).toEqual(isolated);
 return isolated;
}

export function timelineAudioStateFixture(){
 const project=newProject();project.duration=24;project.fps=24;
 const bytes=pcm16WavFixture([Array(4000).fill(16384)]);
 project.assets=[{id:'tone',path:'assets/audio/tone.wav',audio:{name:'Tone',format:'pcm16-wav',sampleRate:8000,channels:1,frames:4000}}];
 project.audioClips=[{id:'enabled',assetId:'tone',layerId:project.layers[0].id,startFrame:0,offsetSamples:0,gain:1},
  {id:'muted',assetId:'tone',startFrame:0,offsetSamples:0,gain:1,muted:true},
  {id:'zero',assetId:'tone',startFrame:0,offsetSamples:0,gain:0},
  {id:'solo',assetId:'tone',startFrame:12,offsetSamples:0,gain:1,solo:true}];
 return {project,bytes};
}

export async function verifyTimelineAudioState(page:Page,original:Project){
 const lane=page.locator('[data-waveform-state]'),description=lane.getByLabel('Visible audio clips at current frame');
 const layerWaves=page.getByRole('img',{name:'Timeline layer audio waveforms',exact:true});
 const layerAudio=layerWaves.locator(`[data-layer-audio="${original.layers[0].id}"]`);
 const activeLayerAudio=layerAudio.locator('[data-layer-audio-active]');
 const silentLayerAudio=layerAudio.locator('[data-layer-audio-silent]');
 await expect(lane).toHaveAttribute('data-waveform-state','ready');
 await expect(description).toHaveAttribute('title',/excluded by Solo/);
 await expect(description).toHaveAttribute('title',/muted/);
 await expect(lane.locator('[data-current-enabled-audio-spans]')).toHaveAttribute('d','');
 await expect(lane.locator('[data-current-silent-audio-spans]')).not.toHaveAttribute('d','');
 await expect(lane.locator('[data-silent-audio-spans]')).toHaveAttribute('d', /^(M0,2H216V44H0Z){3}$/);
 await expect(lane.locator('[data-enabled-audio-spans]')).toHaveAttribute('d', 'M216,2H432V44H216Z');
 await expect(layerAudio).toHaveAttribute('aria-label',/Tone \[excluded by Solo\]/);
 await expect(silentLayerAudio).not.toHaveAttribute('d','');
 await expect(silentLayerAudio).toHaveCSS('stroke-dasharray', /4px.*3px/);
 const waveform = lane.getByRole('slider', { name: 'Audio waveform timeline position' });
 await openTimelineAudioMenu(waveform);
 const menu = page.getByRole('menu', { name: 'Editing actions' });
 await expect(menu.getByRole('menuitem', { name: /^Edit audio clip: Tone/ })).toHaveCount(3);
 await expect(menu.getByRole('menuitem', { name: /^Move audio clip: Tone/ })).toHaveCount(3);
 await menu.getByRole('menuitem', { name: 'Edit audio clip: Tone (clip 2)', exact: true }).click();
 const dialog = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
 await expect(dialog.getByRole('combobox', { name: 'Clip 2 asset', exact: true })).toBeFocused();
 await expect(dialog.getByRole('button', { name: 'Close dialog', exact: true })).toBeInViewport();
 await expect(dialog.getByLabel('Mute clip 2', { exact: true })).toBeChecked();
 await page.keyboard.press('Escape');
 await expect(waveform).toBeFocused();
 const readProject = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1') ?? 'null')?.project as Project | undefined);
 const withoutMuted = { ...original, audioClips: original.audioClips!.filter(clip => clip.id !== 'muted') };
 await openTimelineAudioMenu(waveform);
 await menu.getByRole('menuitem', { name: 'Remove audio clip: Tone (clip 2)', exact: true }).click();
 await expect.poll(readProject).toEqual(withoutMuted);
 await expect(description).not.toHaveAttribute('title', /\bmuted\b/);
 await expect(waveform).toBeFocused();
 await waveform.press('Control+z');
 await expect.poll(readProject).toEqual(original);
 await waveform.press('Control+Shift+z');
 await expect.poll(readProject).toEqual(withoutMuted);
 await waveform.press('Control+z');
 await expect.poll(readProject).toEqual(original);
 const edit=async()=>{await lane.getByRole('button',{name:'Edit timeline audio clips',exact:true}).click();};
 await edit();
 await showAudioClipSection(page, 'Clip settings', 4);
 await page.getByLabel('Solo clip 4 in project mix',{exact:true}).uncheck();await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();await page.keyboard.press('Escape');
 await expect(description).toHaveAttribute('title',/clip volume 0/);
 await expect(lane.locator('[data-current-enabled-audio-spans]')).not.toHaveAttribute('d','');
 await expect(lane.locator('[data-current-silent-audio-spans]')).not.toHaveAttribute('d','');
 const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await expect(layerWaves).toHaveAttribute('data-layer-audio-state','ready');await expect(activeLayerAudio).not.toHaveAttribute('d','');
 await expect(silentLayerAudio).toHaveAttribute('d','');
 await edit();await page.getByLabel('Clip 1 volume (%)',{exact:true}).fill('0');await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();await page.keyboard.press('Escape');
 await expect(layerWaves).toHaveAttribute('data-layer-audio-state','ready');await expect(activeLayerAudio).toHaveAttribute('d','');
 await expect(layerWaves.locator('[data-layer-audio-samples]')).toHaveAttribute('d','');
 await expect(layerAudio).toHaveAttribute('aria-label',/Tone \[clip volume 0\]/);
 await expect(silentLayerAudio).not.toHaveAttribute('d','');
 await page.getByLabel('Drawing stage',{exact:true}).press('Control+z');await expect(activeLayerAudio).not.toHaveAttribute('d','');
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 const clipping=lane.getByRole('button',{name:'Edit clipped timeline audio',exact:true});
 await expect(clipping).toHaveCount(0);
 await edit();await page.getByLabel('Clip 1 volume (%)',{exact:true}).fill('300');await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();await page.keyboard.press('Escape');
 await expect(clipping).toBeVisible();await expect(clipping).toHaveAttribute('title',/Visible frames .*48000 Hz.*peak 1.500/);
 await lane.screenshot({path:test.info().outputPath('timeline-clipping.png')});
 await clipping.click();await expect(page.getByLabel('Clip 1 volume (%)',{exact:true})).toHaveValue('300');
 await page.getByLabel('Scene master volume (%)',{exact:true}).fill('0');await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();await page.keyboard.press('Escape');
 await expect(lane).toHaveAttribute('data-waveform-state','ready');await expect(clipping).toHaveCount(0);
 await page.getByLabel('Drawing stage',{exact:true}).press('Control+z');await expect(clipping).toBeVisible();
 await page.keyboard.press('Control+z');await expect(lane).toHaveAttribute('data-waveform-state','ready');await expect(clipping).toHaveCount(0);
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 await edit();await page.getByLabel('Scene master volume (%)',{exact:true}).fill('0');await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();await page.keyboard.press('Escape');
 await expect(description).toHaveAttribute('title',/scene volume 0/);
 await expect(layerAudio).toHaveAttribute('aria-label',/Tone \[scene volume 0\]/);
 await expect(silentLayerAudio).not.toHaveAttribute('d','');
 await expect(lane.locator('[data-current-enabled-audio-spans]')).toHaveAttribute('d','');
 await page.getByLabel('Drawing stage',{exact:true}).focus();await page.keyboard.press('Control+z');
 await expect(lane.locator('[data-current-enabled-audio-spans]')).not.toHaveAttribute('d','');
 await expect(silentLayerAudio).toHaveAttribute('d','');
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 await verifyAudioFolderCollapse(page);
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 await verifyRootAudioSeeking(page);
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
}

async function verifyAudioFolderCollapse(page:Page){
 const snapshot=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project);
 const layers=page.getByRole('img',{name:'Timeline layer audio waveforms',exact:true});
 await expect(layers).toHaveAttribute('data-layer-audio-state','ready');
 const samples=await layers.locator('[data-layer-audio-samples]').getAttribute('d');
 await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state','ready');
 const scene=page.locator('[data-waveform-samples]'),sceneSamples=await scene.getAttribute('d');
 await page.getByLabel('Timeline frames',{exact:true}).click({position:{x:9,y:40}});
 await page.getByRole('button',{name:'Add new folder',exact:true}).click();
 await page.getByLabel('Folder name',{exact:true}).fill('Audio tracks');await page.getByRole('button',{name:'Create folder',exact:true}).click();
 await page.getByRole('group',{name:'Layer row Layer 1',exact:true}).dragTo(page.getByRole('group',{name:'Folder row Audio tracks',exact:true}));
 const assigned=await snapshot();
 await expect(layers.locator('[data-layer-audio]')).toHaveAttribute('transform','translate(0,53)');
 await expect(layers).toHaveAttribute('data-layer-audio-state','ready');
 // Delay source byte loading across collapse; late completion must not publish a hidden row.
 await page.evaluate(()=>{
  const original=Blob.prototype.arrayBuffer,pending:(()=>void)[]=[];
  Reflect.set(window,'pendingFolderReads',pending);Reflect.set(window,'holdFolderReads',true);
  Reflect.set(window,'completedFolderReads',0);
  Reflect.set(window,'restoreFolderReads',()=>{Blob.prototype.arrayBuffer=original;});
  Blob.prototype.arrayBuffer=function(){return this.type==='audio/wav'&&Reflect.get(window,'holdFolderReads')
   ?new Promise<ArrayBuffer>((resolve,reject)=>pending.push(()=>{original.call(this).then(resolve,reject).finally(()=>Reflect.set(window,'completedFolderReads',Reflect.get(window,'completedFolderReads')+1));}))
   :original.call(this);};
 });
 await page.getByRole('button',{name:'Refresh audio waveform',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'pendingFolderReads') as unknown[]).length)).toBeGreaterThan(0);
 await expect(layers).toHaveAttribute('data-layer-audio-state','loading');
 await page.getByRole('button',{name:'Toggle folder Audio tracks',exact:true}).click();
 await expect(layers).toHaveAttribute('data-layer-audio-state','ready');await expect(layers.locator('[data-layer-audio]')).toHaveCount(0);
 const released=await page.evaluate(()=>{Reflect.set(window,'holdFolderReads',false);const pending=Reflect.get(window,'pendingFolderReads') as (()=>void)[];for(const release of pending)release();Reflect.get(window,'restoreFolderReads')();return pending.length;});
 await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'completedFolderReads'))).toBe(released);
 await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state','ready');
 await expect(layers.locator('[data-layer-audio]')).toHaveCount(0);
 await expect(scene).toHaveAttribute('d',sceneSamples!);expect(await snapshot()).toEqual(assigned);
 await page.getByRole('button',{name:'Toggle folder Audio tracks',exact:true}).click();
 await expect(layers).toHaveAttribute('data-layer-audio-state','ready');
 await expect(layers.locator('[data-layer-audio]')).toHaveAttribute('transform','translate(0,53)');
 await expect(layers.locator('[data-layer-audio-samples]')).toHaveAttribute('d',samples!);
 await expect(scene).toHaveAttribute('d',sceneSamples!);expect(await snapshot()).toEqual(assigned);
 await page.getByLabel('Drawing stage',{exact:true}).press('Control+z');await page.keyboard.press('Control+z');
 await expect(layers).toHaveAttribute('data-layer-audio-state','ready');
 await expect(layers.locator('[data-layer-audio]')).toHaveAttribute('transform','translate(0,25)');
 await expect(layers.locator('[data-layer-audio-samples]')).toHaveAttribute('d',samples!);
}

async function verifyRootAudioSeeking(page:Page){
 const lane=page.locator('[data-waveform-state]'),toggle=page.getByRole('button',{name:'Audition timeline seeking',exact:true}),slider=page.getByRole('slider',{name:'Audio waveform timeline position',exact:true});
 await expect(toggle).toHaveAttribute('aria-pressed','false');
 await page.evaluate(()=>{
  const Base=window.AudioContext,contexts:AudioContext[]=[],sources:AudioBufferSourceNode[]=[];Reflect.set(window,'scrubContexts',contexts);Reflect.set(window,'scrubSources',sources);Reflect.set(window,'scrubStarts',0);
  window.AudioContext=class extends Base{
   constructor(options?:AudioContextOptions){super(options);contexts.push(this);}
   override resume(){if(Reflect.get(window,'holdScrubResume'))return new Promise<void>(resolve=>Reflect.set(window,'releaseScrubResume',resolve));return super.resume();}
   override createBufferSource(){const source=super.createBufferSource(),start=source.start.bind(source);source.start=(...args:[number?,number?,number?])=>{Reflect.set(window,'scrubStarts',Reflect.get(window,'scrubStarts')+1);start(...args);};sources.push(source);return source;}
  };
 });
 await slider.press('ArrowRight');expect(await page.evaluate(()=>Reflect.get(window,'scrubStarts'))).toBe(0);
 await toggle.click();await expect(toggle).toHaveAttribute('data-audition-ready','true');await slider.press('ArrowRight');
 await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'scrubStarts'))).toBe(1);
 const actual=await page.evaluate(()=>{const buffer=(Reflect.get(window,'scrubSources') as AudioBufferSourceNode[])[0].buffer!;let error=0;for(let c=0;c<buffer.numberOfChannels;c++)for(const value of buffer.getChannelData(c))error=Math.max(error,Math.abs(value-.5));return {rate:buffer.sampleRate,frames:buffer.length,channels:buffer.numberOfChannels,error};});
 expect(actual).toEqual({rate:48000,frames:2000,channels:2,error:0});
 await page.evaluate(()=>Reflect.set(window,'holdScrubResume',true));await slider.press('ArrowRight');
 await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'scrubSources') as AudioBufferSourceNode[]).length)).toBe(2);
 await toggle.click();await page.evaluate(()=>{Reflect.set(window,'holdScrubResume',false);Reflect.get(window,'releaseScrubResume')();});
 await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'scrubContexts') as AudioContext[]).every(context=>context.state==='closed'))).toBe(true);
 expect(await page.evaluate(()=>Reflect.get(window,'scrubStarts'))).toBe(1);
 await slider.press('ArrowRight');expect(await page.evaluate(()=>Reflect.get(window,'scrubStarts'))).toBe(1);
 await toggle.click();await expect(toggle).toHaveAttribute('data-audition-ready','true');
 const box=(await slider.boundingBox())!;await page.mouse.move(box.x+5*18+9,box.y+20);await page.mouse.down();await page.mouse.move(box.x+7*18+9,box.y+20);await page.mouse.up();
 await expect(slider).toHaveAttribute('aria-valuenow','8');await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'scrubStarts'))).toBeGreaterThan(1);
 await page.evaluate(()=>Reflect.set(window,'holdScrubResume',true));await slider.press('ArrowRight');
 await lane.getByRole('button',{name:'Edit timeline audio clips',exact:true}).click();
 const started=await page.evaluate(()=>Reflect.get(window,'scrubStarts'));await page.evaluate(()=>{Reflect.set(window,'holdScrubResume',false);Reflect.get(window,'releaseScrubResume')();});
 await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'scrubContexts') as AudioContext[]).every(context=>context.state==='closed'))).toBe(true);
 expect(await page.evaluate(()=>Reflect.get(window,'scrubStarts'))).toBe(started);await page.keyboard.press('Escape');
 // A platform/competing gesture can release capture before pointerup. Pending audio must not outlive that drag.
 await slider.evaluate(element=>element.addEventListener('pointerdown',event=>Reflect.set(window,'scrubPointerId',(event as PointerEvent).pointerId),{once:true}));
 await page.evaluate(()=>{Reflect.set(window,'holdScrubResume',true);Reflect.deleteProperty(window,'releaseScrubResume');});
 const sources = () => page.evaluate(() => (Reflect.get(window, 'scrubSources') as AudioBufferSourceNode[]).length);
 const beforeDrag = await sources();
 await page.mouse.move(box.x+5*18+9,box.y+20);await page.mouse.down();
 await page.mouse.move(box.x+5*18+10,box.y+20);
 await page.mouse.move(box.x+5*18+12,box.y+20);
 await expect(slider).toHaveAttribute('aria-valuenow','6');
 expect(await sources()).toBe(beforeDrag + 1);
 await expect.poll(()=>page.evaluate(()=>typeof Reflect.get(window,'releaseScrubResume'))).toBe('function');
 const beforeLoss=await page.evaluate(()=>Reflect.get(window,'scrubStarts'));
 await slider.evaluate(element=>element.releasePointerCapture(Reflect.get(window,'scrubPointerId')));
 await page.mouse.move(box.x+6*18+9,box.y+20);
 await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'scrubContexts') as AudioContext[]).every(context=>context.state==='closed'))).toBe(true);
 await page.evaluate(()=>{Reflect.set(window,'holdScrubResume',false);Reflect.get(window,'releaseScrubResume')();});
 await page.mouse.up();expect(await page.evaluate(()=>Reflect.get(window,'scrubStarts'))).toBe(beforeLoss);
 // Ordinary pointerup releases capture too, but must retain the accepted frame audition.
 await page.evaluate(()=>{Reflect.set(window,'holdScrubResume',true);Reflect.deleteProperty(window,'releaseScrubResume');});
 await page.mouse.move(box.x+7*18+9,box.y+20);await page.mouse.down();await page.mouse.up();
 await expect.poll(()=>page.evaluate(()=>typeof Reflect.get(window,'releaseScrubResume'))).toBe('function');
 await page.evaluate(()=>{Reflect.set(window,'holdScrubResume',false);Reflect.get(window,'releaseScrubResume')();});
 await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'scrubStarts'))).toBe(beforeLoss+1);
 // Losing app focus ends the gesture, so returning with the button held cannot resume seeking.
 await page.evaluate(()=>{Reflect.set(window,'holdScrubResume',true);Reflect.deleteProperty(window,'releaseScrubResume');});
 await page.mouse.move(box.x+5*18+9,box.y+20);await page.mouse.down();
 await expect.poll(()=>page.evaluate(()=>typeof Reflect.get(window,'releaseScrubResume'))).toBe('function');
 const beforeBlur=await page.evaluate(()=>Reflect.get(window,'scrubStarts'));
 await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
 await page.mouse.move(box.x+7*18+9,box.y+20);
 await expect(slider).toHaveAttribute('aria-valuenow','6');
 await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'scrubContexts') as AudioContext[]).every(context=>context.state==='closed'))).toBe(true);
 await page.evaluate(()=>{Reflect.set(window,'holdScrubResume',false);Reflect.get(window,'releaseScrubResume')();});
 await page.mouse.up();expect(await page.evaluate(()=>Reflect.get(window,'scrubStarts'))).toBe(beforeBlur);
 await page.mouse.click(box.x+7*18+9,box.y+20);await expect(slider).toHaveAttribute('aria-valuenow','8');
 await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'scrubStarts'))).toBe(beforeBlur+1);
 await toggle.click();

 const timeline = page.getByLabel('Timeline frames', { exact: true });
 const ruler = (await timeline.boundingBox())!;
 const pointer = (frame: number) => page.mouse.move(ruler.x + frame * 18 + 9, ruler.y + 10);
 const starts = () => page.evaluate(() => Reflect.get(window, 'scrubStarts') as number);
 await pointer(4);
 await page.mouse.down();
 await page.mouse.up();
 await expect(slider).toHaveAttribute('aria-valuenow', '5');
 expect(await starts()).toBe(beforeBlur + 1);

 await toggle.click();
 await expect(toggle).toHaveAttribute('data-audition-ready', 'true');
 await pointer(5);
 await page.mouse.down();
 await expect.poll(starts).toBe(beforeBlur + 2);
 await pointer(7);
 await expect(slider).toHaveAttribute('aria-valuenow', '8');
 await expect.poll(starts).toBe(beforeBlur + 3);
 await pointer(5);
 await expect(slider).toHaveAttribute('aria-valuenow', '6');
 await expect.poll(starts).toBe(beforeBlur + 4);
 await page.mouse.up();
 expect(await starts()).toBe(beforeBlur + 4);
 const rulerAudio = await page.evaluate(() => {
  const source = (Reflect.get(window, 'scrubSources') as AudioBufferSourceNode[]).at(-1)!;
  const audio = source.buffer!;
  return { frames: audio.length, rate: audio.sampleRate, channelCount: audio.numberOfChannels,
    exact: [0, 1].every(channel => audio.getChannelData(channel).every(sample => sample === .5)) };
 });
 expect(rulerAudio).toEqual({ frames: 2000, rate: 48000, channelCount: 2, exact: true });

 // Escape cancels an audition whose AudioContext has yet to resume.
 await page.evaluate(() => { Reflect.set(window, 'holdScrubResume', true); Reflect.deleteProperty(window, 'releaseScrubResume'); });
 await pointer(6);
 await page.mouse.down();
 await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, 'releaseScrubResume'))).toBe('function');
 await timeline.press('Escape');
 await page.evaluate(() => { Reflect.set(window, 'holdScrubResume', false); Reflect.get(window, 'releaseScrubResume')(); });
 await page.mouse.up();
 await expect.poll(() => page.evaluate(() =>
  (Reflect.get(window, 'scrubContexts') as AudioContext[]).every(context => context.state === 'closed'))).toBe(true);
 expect(await starts()).toBe(beforeBlur + 4);
 await toggle.click();
}

export function stereoTimelineWaveformFixture() {
 const project = newProject();
 project.fps = 100;
 project.duration = 180;
 const path = 'assets/audio/stereo.wav';
 project.assets = [{ id: 'stereo', path, audio: { name: 'Stereo tone', format: 'pcm16-wav', sampleRate: 48000, channels: 2, frames: 1440 } }];
 project.audioClips = [{ id: 'stereo-clip', assetId: 'stereo', layerId: project.layers[0].id,
  startFrame: 6, offsetSamples: 480, gain: 1 }];
 const left = [...Array(480).fill(24576), ...Array(480).fill(8192), ...Array(480).fill(0)];
 const right = [...Array(480).fill(-24576), ...Array(480).fill(0), ...Array(480).fill(-16384)];
 return { project, path, bytes: pcm16WavFixture([left, right], 48000) };
}

export async function verifyStereoTimelineWaveform(page: Page, checkReads?: () => Promise<number>) {
 const timeline = page.getByRole('region', { name: 'Timeline', exact: true });
 const lane = timeline.locator('[data-waveform-state]');
 const toggle = lane.getByRole('button', { name: 'Separate left and right waveforms', exact: true });
 const left = lane.locator('[data-waveform-channel="left"]');
 const right = lane.locator('[data-waveform-channel="right"]');
 const combined = lane.locator('[data-waveform-samples]');
 const waves = timeline.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
 const rowLeft = waves.locator('[data-layer-audio-channel="left"]');
 const rowRight = waves.locator('[data-layer-audio-channel="right"]');
 const rowCombined = waves.locator('[data-layer-audio-samples]');
 const position = lane.getByRole('slider', { name: 'Audio waveform timeline position', exact: true });
 const path = (first: number, width: number, extent: string) =>
  Array.from({ length: width }, (_, pixel) => 'M' + (first + pixel + .5) + ',' + extent).join('');
 await expect(lane).toHaveAttribute('data-waveform-state', 'ready');
 await expect(waves).toHaveAttribute('data-layer-audio-state', 'ready');
 await expect(combined).toHaveAttribute('d', path(108, 18, '18.00V23.00') + path(126, 18, '23.00V33.00'));
 const reads = await checkReads?.();
 await expect(toggle).toHaveAttribute('aria-pressed', 'false');
 await toggle.press('Enter');
 await expect(toggle).toHaveAttribute('aria-pressed', 'true');
 await expect(left).toHaveAttribute('d', path(108, 18, '18.00V23.00'));
 await expect(right).toHaveAttribute('d', path(126, 18, '23.00V33.00'));
 await expect(rowLeft).toHaveAttribute('d', path(108, 18, '18.00V23.00'), { timeout: 4000 });
 await expect(rowRight).toHaveAttribute('d', path(126, 18, '23.00V33.00'));
 await expect(rowCombined).toHaveCount(0);
 await expect(combined).toHaveCount(0);
 await toggle.press('Enter');
 await expect(combined).toHaveAttribute('d', path(108, 18, '18.00V23.00') + path(126, 18, '23.00V33.00'));
 await toggle.press('Space');
 await expect(left).toHaveAttribute('d', path(108, 18, '18.00V23.00'));
 expect(await checkReads?.()).toBe(reads);

 const canvas = timeline.getByLabel('Timeline frames', { exact: true });
 const box = (await canvas.boundingBox())!;
 // The layer list divider covers the first pixels of the frames (Dec 3), so point a little further in.
 await page.mouse.move(box.x + 12, box.y + 10);
 await page.mouse.wheel(0, -100);
 await expect(left).toHaveAttribute('d', path(144, 24, '18.00V23.00'));
 const rail = timeline.getByRole('scrollbar', { name: 'Timeline scroll', exact: true });
 await rail.evaluate(element => { element.scrollLeft = 6 * 24; });
 await expect(lane).toHaveAttribute('data-start-frame', '6');
 await expect(left).toHaveAttribute('d', path(0, 24, '18.00V23.00'));
 await expect(right).toHaveAttribute('d', path(24, 24, '23.00V33.00'));
 await expect(rowLeft).toHaveAttribute('d', path(0, 24, '18.00V23.00'));
 await expect(rowRight).toHaveAttribute('d', path(24, 24, '23.00V33.00'));
 await position.click({ position: { x: 25, y: 34 } });
 await expect(waves.locator('[data-layer-audio-active]')).toHaveAttribute('d', 'M0,2H48V26H0Z');
 await toggle.press('Enter');
 await expect(rowCombined).toHaveAttribute('d', path(0, 24, '18.00V23.00') + path(24, 24, '23.00V33.00'));
 await toggle.press('Enter');
 await expect(rowRight).toHaveAttribute('d', path(24, 24, '23.00V33.00'));
 await expect(position).toHaveAttribute('aria-valuenow', '8');
 await expect(lane.locator('[data-current-enabled-audio-spans]')).toHaveAttribute('d', 'M0,2H48V44H0Z');
 return timeline;
}
