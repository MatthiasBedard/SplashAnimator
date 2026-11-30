import {expect,type Page} from '@playwright/test';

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
 await expect(dialog.locator('[data-audio-clip]').nth(1).locator('select').first()).toBeFocused();
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();expect(await read()).toEqual(expected);
 await open();await expect(dialog.getByLabel('Clip 2 start frame',{exact:true})).toHaveCount(0);
 await dialog.getByRole('button',{name:'Add audio clip',exact:true}).click();await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
 const added=await read();expect(added.audioClips[1]).toMatchObject({assetId:expected.assets[0].id,startFrame:6,offsetSamples:0,gain:1});
 expect({...added,audioClips:added.audioClips.slice(0,1)}).toEqual(expected);
 await page.getByLabel('Drawing stage',{exact:true}).press('Control+z');expect(await read()).toEqual(expected);
 await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(added);
 return added;
}
