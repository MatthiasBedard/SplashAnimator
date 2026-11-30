import {expect,type Page} from '@playwright/test';

/** Exercise file drops through the editor's DOM drop handlers, retaining the import confirmation. */
export async function dropFlacOnTimeline(page:Page,bytes:Uint8Array,name:string,frame:number){
 const dialog=page.getByRole('dialog',{name:'Import audio',exact:true});
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
 const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 await expect(page.locator('.library-drop-hint')).toContainText('FLAC');
 await page.getByRole('group',{name:'Library browser',exact:true}).evaluate((element,{bytes,name})=>{
  const dataTransfer=new DataTransfer();dataTransfer.items.add(new File([Uint8Array.from(bytes)],name,{type:'audio/flac'}));
  element.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
 },{bytes:[...bytes],name});
 await expect(dialog.getByText(`Selected: ${name}`,{exact:true})).toBeVisible();
 await expect(dialog.getByLabel(`Place on timeline at frame ${frame+1}`,{exact:true})).not.toBeChecked();
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 const timeline=page.getByLabel('Timeline frames',{exact:true});
 const drop=async(fileName:string)=>timeline.evaluate((element,{bytes,name,frame})=>{
  const dataTransfer=new DataTransfer(),box=element.getBoundingClientRect();
  dataTransfer.items.add(new File([Uint8Array.from(bytes)],name,{type:'audio/flac'}));
  element.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer,clientX:box.x+frame*18+9,clientY:box.y+10}));
 },{bytes:[...bytes],name:fileName,frame});
 await drop('unsupported.txt');await expect(dialog).not.toBeVisible();
 await expect(page.getByRole('alert')).toContainText('FLAC');
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 await drop(name);await expect(dialog.getByText(`Selected: ${name}`,{exact:true})).toBeVisible();
 await expect(page.getByRole('alert')).toHaveCount(0);
 await expect(dialog.getByLabel(`Place on timeline at frame ${frame+1}`,{exact:true})).toBeChecked();
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 await drop(name);
}
