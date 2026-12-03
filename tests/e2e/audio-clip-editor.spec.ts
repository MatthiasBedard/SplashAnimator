import {expect,test} from './editor-test';
import {newLayer,newProject,setAudioClips,type Project} from '../../packages/document/src';

for (const viewport of [{width:1440,height:900},{width:420,height:620}]) test(
  `audio clip editing fits a ${viewport.width}px viewport and preserves the draft across sections`,
  async ({page},testInfo) => {
    await page.setViewportSize(viewport);
    const project = newProject();
    project.layers[0].name = 'Voiceover';
    const locked = newLayer('Sound effects');
    locked.locked = true;
    project.layers.push(locked);
    const name = 'Take 03 — narration from the end of the sequence with a deliberately long Library asset name';
    project.assets = [
      {id:'voice',path:'assets/audio/voice.wav',audio:{name,format:'pcm16-wav',sampleRate:8000,channels:1,frames:8000}},
      {id:'door',path:'assets/audio/door.wav',audio:{name:'Door closing',format:'pcm16-wav',sampleRate:8000,channels:1,frames:3200}},
    ];
    setAudioClips(project,[
      {id:'voice-clip',assetId:'voice',layerId:project.layers[0].id,startFrame:0,offsetSamples:0,gain:1},
      {id:'door-clip',assetId:'door',layerId:locked.id,startFrame:0,offsetSamples:0,gain:1},
    ]);
    await page.addInitScript(project=>{
      if(window===window.top&&!localStorage.getItem('splash-recovery-v1'))
        localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
    },project);
    await page.goto('/');
    await page.getByRole('button',{name:'Recover changes',exact:true}).click();
    const open = async () => {
      await page.getByRole('button',{name:'Control',exact:true}).click();
      await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();
    };
    await open();
    const dialog=page.getByRole('dialog',{name:'Edit audio clips',exact:true});
    const tab=(name:string)=>dialog.getByRole('tab',{name,exact:true});
    const select=(number:number)=>dialog.getByRole('button',{name:`Select clip ${number}`,exact:true});
    const apply=dialog.getByRole('button',{name:'Apply audio clips',exact:true});
    const close=dialog.getByRole('button',{name:'Close dialog',exact:true});
    const checkLayout=async()=>{
      const extra = await dialog.evaluate(dialog=>Math.max(...Array.from(
        dialog.querySelectorAll<HTMLElement>('.popup-body,.section-scroll,.clip-list,footer'),
        element=>element.scrollWidth-element.clientWidth)));
      expect(extra).toBeLessThanOrEqual(1);
      await expect(apply).toBeInViewport();
      await expect(close).toBeInViewport();
    };
    const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
    await expect(dialog.getByRole('heading',{name,exact:true})).toBeVisible();
    await expect(dialog.getByLabel('Clip 2 asset',{exact:true})).toHaveCount(0);
    await checkLayout();
    if(viewport.width>1000)expect((await dialog.boundingBox())!.width).toBeGreaterThan(1000);
    await dialog.screenshot({path:testInfo.outputPath('clip-settings.png')});

    await dialog.getByLabel('Clip 1 volume (%)',{exact:true}).fill('65');
    await tab('Clip settings').press('ArrowRight');
    await expect(tab('Trim & fades')).toBeFocused();
    await dialog.getByLabel('Clip 1 source in point (seconds)',{exact:true}).fill('0.1');
    await checkLayout();
    await tab('Mix & curves').click();
    await dialog.getByText('Left and right volume curves',{exact:true}).click();
    await checkLayout();
    await dialog.locator('.section-scroll').evaluate(element=>element.scrollTop=element.scrollHeight);
    await checkLayout();
    await select(2).click();
    await tab('Clip settings').click();
    await expect(dialog.getByLabel('Clip 2 volume (%)',{exact:true})).toBeDisabled();
    await select(1).click();
    await expect(dialog.getByLabel('Clip 1 volume (%)',{exact:true})).toHaveValue('65');
    expect((await read()).audioClips).toEqual(project.audioClips);
    await apply.click();
    expect((await read()).audioClips).toEqual([{...project.audioClips![0],gain:.65,offsetSamples:800},project.audioClips![1]]);

    await dialog.getByLabel('Clip 1 volume (%)',{exact:true}).fill('40');
    await close.click();
    await open();
    await expect(dialog.getByLabel('Clip 1 volume (%)',{exact:true})).toHaveValue('65');
  },
);
