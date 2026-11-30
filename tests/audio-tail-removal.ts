import {expect,type Page} from '@playwright/test';
import {audioFadeFixture} from './audio-fade-preset';

export function audioTailFixture(){const fixture=audioFadeFixture();fixture.project.audioClips![0].repeatCount=3;return fixture;}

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
