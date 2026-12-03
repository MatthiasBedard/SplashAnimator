import { openTimelineAudioMenu } from './timeline-audio-menu';
import {expect,type Page} from '@playwright/test';
import type {Project} from '../packages/document/src';

export async function duplicateAudioClipFromTimeline(page: Page, project: Project, layer = false, destinationLayerId?: string) {
 const timeline = page.getByLabel('Timeline frames', { exact: true });
 const waveform = page.getByRole('slider', { name: 'Audio waveform timeline position', exact: true });
 const origin = layer ? timeline : waveform;
 const clip = project.audioClips![0];
 const dialog = page.getByRole('dialog', { name: 'Duplicate audio clip', exact: true });
 const destination = dialog.getByLabel('Destination frame', { exact: true });
 const layerChoice = dialog.getByRole('combobox', { name: 'Destination layer', exact: true });
 const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1') ?? 'null')?.project as Project | undefined);
 const before = await read();
 const open = async () => {
  await expect(origin).toBeVisible();
  await openTimelineAudioMenu(origin, { x: clip.startFrame * 18 + 8, y: layer ? 40 : 16 });
  await page.getByRole('menuitem', { name: 'Duplicate audio clip: Tone…', exact: true }).press('Enter', { timeout: 5000 });
  await expect(destination).toBeFocused();
 };
 await open();
 await expect(layerChoice).toHaveValue(clip.layerId ?? '');
 if (destinationLayerId !== undefined) {
  await expect(layerChoice.getByRole('option', { name: 'Locked audio (locked)', exact: true })).toHaveJSProperty('disabled', true);
  await layerChoice.selectOption(destinationLayerId);
 }
 await destination.fill('25');
 await destination.press('Enter');
 await expect(dialog.getByRole('alert')).toContainText('whole frame');
 await destination.fill('6');
 await destination.press('Enter');
 await expect(dialog.getByRole('alert')).toContainText('keyframe');
 await destination.press('Escape');
 await expect(origin).toBeFocused();
 expect(await read()).toEqual(before);
 await open();
 await expect(layerChoice).toHaveValue(clip.layerId ?? '');
 if (destinationLayerId !== undefined) await layerChoice.selectOption(destinationLayerId);
 await destination.fill('7');
 await dialog.getByRole('button', { name: 'Duplicate clip', exact: true }).press('Enter');
 await expect(dialog).toHaveCount(0);
 await expect(origin).toBeFocused();
 await expect(waveform).toHaveAttribute('aria-valuenow', '7');
 await expect.poll(async () => (await read())?.audioClips?.length).toBe(2);
 const copy = (await read())!.audioClips![1];
 expect(copy.id).not.toBe(clip.id);
 const expected = { ...project, audioClips: [clip, { ...clip, id: copy.id, startFrame: 6,
  ...(destinationLayerId === undefined ? {} : { layerId: destinationLayerId }) }] };
 expect(await read()).toEqual(expected);
 await origin.press('Control+z');
 await expect.poll(read).toEqual(project);
 await origin.press('Control+Shift+z');
 await expect.poll(read).toEqual(expected);
 return expected;
}

export async function moveAudioClipFromTimeline(page: Page, project: Project, layer = false, destinationLayerId?: string) {
 const timeline = page.getByLabel('Timeline frames', { exact: true });
 const waveform = page.getByRole('slider', { name: 'Audio waveform timeline position', exact: true });
 const origin = layer ? timeline : waveform;
 const clip = project.audioClips![0];
 const dialog = page.getByRole('dialog', { name: 'Move audio clip', exact: true });
 const destination = dialog.getByLabel('Destination frame', { exact: true });
 const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1') ?? 'null')?.project);
 const before = await read();
 const open = async () => {
  await openTimelineAudioMenu(origin, { x: clip.startFrame * 18 + 8, y: layer ? 40 : 16 });
  const command = page.getByRole('menuitem', { name: 'Move audio clip: Tone…', exact: true });
  await expect(command).toBeVisible();
  await command.press('Enter');
  await expect(destination).toBeFocused();
  await expect(destination).toHaveValue(String(clip.startFrame + 1));
 };
 await open();
 await destination.fill('0');
 await destination.press('Enter');
 await expect(dialog.getByRole('alert')).toContainText('whole frame');
 expect(await read()).toEqual(before);
 await destination.fill('6');
 await destination.press('Enter');
 await expect(dialog.getByRole('alert')).toContainText('keyframe');
 expect(await read()).toEqual(before);
 await destination.press('Escape');
 await expect(origin).toBeFocused();
 expect(await read()).toEqual(before);
 await open();
 const destinationFrame = destinationLayerId === undefined ? 7 : clip.startFrame + 1;
 if (destinationLayerId === undefined) await destination.fill(String(destinationFrame));
 else await dialog.getByRole('combobox', { name: 'Destination layer', exact: true }).selectOption(destinationLayerId);
 await destination.press('Enter');
 await expect(dialog).toHaveCount(0);
 await expect(origin).toBeFocused();
 await expect(waveform).toHaveAttribute('aria-valuenow', String(destinationFrame));
 const expected = structuredClone(project);
 expected.audioClips![0].startFrame = destinationFrame - 1;
 if (destinationLayerId !== undefined) expected.audioClips![0].layerId = destinationLayerId;
 await expect.poll(read).toEqual(expected);
 await origin.press('Control+z');
 await expect.poll(read).toEqual(project);
 await origin.press('Control+Shift+z');
 await expect.poll(read).toEqual(expected);
 return expected;
}

export async function moveAudioClipToPlayhead(page:Page){
 const timeline=page.getByLabel('Timeline frames',{exact:true});
 for(let i=0;i<6;i++)await timeline.press('ArrowRight');
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project);
 const open=async()=>{await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();};
 await open();const dialog=page.getByRole('dialog',{name:'Edit audio clips',exact:true}),move=dialog.getByRole('button',{name:'Move clip 1 to frame 7',exact:true});
 await expect(move).toBeVisible();await move.press('Enter');await expect(move).toBeFocused();
 await expect(dialog.getByLabel('Clip 1 start frame',{exact:true})).toHaveValue('7');
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();await open();
 await expect(dialog.getByLabel('Clip 1 start frame',{exact:true})).toHaveValue('4');
 await move.click();await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
 const expected=await read();expect(expected.audioClips[0]).toMatchObject({startFrame:6,offsetSamples:400,endSamples:2400,gain:.5,repeatCount:2});
 await page.getByLabel('Drawing stage',{exact:true}).press('Control+z');expect((await read()).audioClips[0].startFrame).toBe(3);
 await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(expected);
 await open();await dialog.getByRole('button',{name:'Add audio clip',exact:true}).press('Enter');
 await expect(dialog.getByLabel('Clip 2 start frame',{exact:true})).toHaveValue('7');
 await expect(dialog.getByLabel('Clip 2 asset', { exact: true })).toBeFocused();
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();expect(await read()).toEqual(expected);
 await open();await expect(dialog.getByRole('button',{name:'Select clip 2',exact:true})).toHaveCount(0);
 await dialog.getByRole('button',{name:'Add audio clip',exact:true}).click();await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
 const added=await read();expect(added.audioClips[1]).toMatchObject({assetId:expected.assets[0].id,startFrame:6,offsetSamples:0,gain:1});
 expect({...added,audioClips:added.audioClips.slice(0,1)}).toEqual(expected);
 await page.getByLabel('Drawing stage',{exact:true}).press('Control+z');expect(await read()).toEqual(expected);
 await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(added);
 return added;
}
