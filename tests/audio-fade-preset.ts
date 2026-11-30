import {expect,type Page} from '@playwright/test';
import {newProject,type Project} from '../packages/document/src';
import {pcm16WavFixture} from './wav-fixture';

export function audioFadeFixture(){
 const project=newProject();project.duration=24;project.fps=24;project.schemaVersion=71;project.audioMasterGain=.5;
 const bytes=pcm16WavFixture([Array(4000).fill(16384)]);
 project.assets=[{id:'tone',path:'assets/audio/tone.wav',audio:{name:'Tone',format:'pcm16-wav',sampleRate:8000,channels:1,frames:4000}}];
 project.audioClips=[{id:'tone-clip',assetId:'tone',startFrame:3,offsetSamples:400,endSamples:2400,gain:.5,repeatCount:2}];
 return {project,bytes};
}

export async function trimAudioWaveform(page: Page, project: Project) {
 const dialog = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
 const open = async () => {
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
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
 await expect(waveform.locator('[data-source-trim-samples]')).not.toHaveAttribute('d', '');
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
 const open=async()=>{await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();};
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
