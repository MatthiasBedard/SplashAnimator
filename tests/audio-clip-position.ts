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
 return expected;
}
