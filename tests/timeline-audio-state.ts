import {expect,type Page} from '@playwright/test';
import {newProject} from '../packages/document/src';
import {pcm16WavFixture} from './wav-fixture';

export function timelineAudioStateFixture(){
 const project=newProject();project.duration=24;project.fps=24;project.schemaVersion=71;
 const bytes=pcm16WavFixture([Array(4000).fill(16384)]);
 project.assets=[{id:'tone',path:'assets/audio/tone.wav',audio:{name:'Tone',format:'pcm16-wav',sampleRate:8000,channels:1,frames:4000}}];
 project.audioClips=[{id:'enabled',assetId:'tone',startFrame:0,offsetSamples:0,gain:1},
  {id:'muted',assetId:'tone',startFrame:0,offsetSamples:0,gain:1,muted:true},
  {id:'zero',assetId:'tone',startFrame:0,offsetSamples:0,gain:0},
  {id:'solo',assetId:'tone',startFrame:12,offsetSamples:0,gain:1,solo:true}];
 return {project,bytes};
}

export async function verifyTimelineAudioState(page:Page){
 const lane=page.locator('[data-waveform-state]'),description=lane.getByLabel('Visible audio clips at current frame');
 await expect(lane).toHaveAttribute('data-waveform-state','ready');
 await expect(description).toHaveAttribute('title',/excluded by Solo/);
 await expect(description).toHaveAttribute('title',/muted/);
 await expect(lane.locator('[data-current-enabled-audio-spans]')).toHaveAttribute('d','');
 await expect(lane.locator('[data-current-silent-audio-spans]')).not.toHaveAttribute('d','');
 const edit=async()=>{await lane.getByRole('button',{name:'Edit timeline audio clips',exact:true}).click();};
 await edit();await page.getByLabel('Solo clip 4 in project mix',{exact:true}).uncheck();await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();await page.keyboard.press('Escape');
 await expect(description).toHaveAttribute('title',/clip volume 0/);
 await expect(lane.locator('[data-current-enabled-audio-spans]')).not.toHaveAttribute('d','');
 await expect(lane.locator('[data-current-silent-audio-spans]')).not.toHaveAttribute('d','');
 const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await edit();await page.getByLabel('Scene master volume (%)',{exact:true}).fill('0');await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();await page.keyboard.press('Escape');
 await expect(description).toHaveAttribute('title',/scene volume 0/);
 await expect(lane.locator('[data-current-enabled-audio-spans]')).toHaveAttribute('d','');
 await page.getByLabel('Drawing stage',{exact:true}).focus();await page.keyboard.press('Control+z');
 await expect(lane.locator('[data-current-enabled-audio-spans]')).not.toHaveAttribute('d','');
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
}
