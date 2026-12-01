import {expect,type Page} from '@playwright/test';
import {audioFadeFixture} from './audio-fade-preset';
import {setLayerFrameCount, type Project} from '../packages/document/src';

export function audioTailFixture(){const fixture=audioFadeFixture();fixture.project.audioClips![0].repeatCount=3;return fixture;}

export function shiftedAudioTailFixture() {
 const fixture = audioFadeFixture();
 const { project } = fixture;
 project.schemaVersion = 72;
 setLayerFrameCount(project.layers[0], 20, project.duration);
 Object.assign(project.audioClips![0], { startFrame: 12, layerId: project.layers[0].id });
 return fixture;
}

export async function removeFramesBeforeAudio(page: Page, original: Project) {
 const timeline = page.getByLabel('Timeline frames', { exact: true });
 const waveform = page.locator(`[data-layer-audio="${original.layers[0].id}"] [data-layer-audio-samples]`);
 const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1') ?? 'null')?.project as Project | undefined);
 await expect(waveform).toHaveAttribute('d', /^M216\.5,/);
 await timeline.click({ position: { x: 4 * 18 + 9, y: 40 } });
 await timeline.click({ position: { x: 6 * 18 + 9, y: 40 }, modifiers: ['Shift'] });
 await page.getByRole('button', { name: 'Remove layer frames', exact: true }).click();
 const expected = structuredClone(original);
 expected.duration = 21;
 setLayerFrameCount(expected.layers[0], 17, expected.duration);
 expected.audioClips![0].startFrame = 9;
 await expect.poll(read).toEqual(expected);
 await expect(waveform).toHaveAttribute('d', /^M162\.5,/);
 await timeline.press('Control+z');
 await expect.poll(read).toEqual(original);
 await expect(waveform).toHaveAttribute('d', /^M216\.5,/);
 await timeline.press('Control+Shift+z');
 await expect.poll(read).toEqual(expected);
 await expect(waveform).toHaveAttribute('d', /^M162\.5,/);
 return expected;
}

export async function removeArtworkTail(page:Page){
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project);
 const remove=async()=>{
  const timeline=page.getByLabel('Timeline frames',{exact:true});
  await timeline.click({position:{x:9+18*6,y:40}});await page.keyboard.down('Shift');
  await timeline.click({position:{x:9+18*23,y:40}});await page.keyboard.up('Shift');
  await page.getByRole('button',{name:'Remove layer frames',exact:true}).click();
 };
 const undo=async()=>{await page.getByLabel('Drawing stage',{exact:true}).press('Control+z');};
 await remove();const finite=await read();expect(finite.duration).toBe(21);expect(finite.audioClips).toEqual(audioTailFixture().project.audioClips);
 await undo();expect((await read()).duration).toBe(24);
 await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(finite);await undo();
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();
 await page.getByLabel('Loop clip 1 to scene end',{exact:true}).check();await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();await page.keyboard.press('Escape');
 await remove();expect((await read()).duration).toBe(24);expect((await read()).audioClips[0].loopToEnd).toBe(true);
 await undo();await undo();await remove();expect(await read()).toEqual(finite);
 return finite;
}
