import {expect,type Page} from '@playwright/test';
import {newProject} from '../packages/document/src';
import {pcm16WavFixture} from './wav-fixture';

export function audioFadeFixture(){
 const project=newProject();project.duration=24;project.fps=24;project.schemaVersion=71;project.audioMasterGain=.5;
 const bytes=pcm16WavFixture([Array(4000).fill(16384)]);
 project.assets=[{id:'tone',path:'assets/audio/tone.wav',audio:{name:'Tone',format:'pcm16-wav',sampleRate:8000,channels:1,frames:4000}}];
 project.audioClips=[{id:'tone-clip',assetId:'tone',startFrame:3,offsetSamples:400,endSamples:2400,gain:.5,repeatCount:2}];
 return {project,bytes};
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
