import type {Page} from '@playwright/test';

export async function showAudioClipSection(page:Page,section:'Clip settings'|'Trim & fades'|'Mix & curves',clip?:number){
  const dialog=page.getByRole('dialog',{name:'Edit audio clips',exact:true});
  if(clip!==undefined){
    const row=dialog.getByRole('button',{name:`Select clip ${clip}`,exact:true});
    if(await row.getAttribute('aria-current')!=='true')await row.click();
  }
  await dialog.getByRole('tab',{name:section,exact:true}).click();
}
