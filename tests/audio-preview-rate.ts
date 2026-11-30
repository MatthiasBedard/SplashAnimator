import {expect,type Page} from '@playwright/test';
import {pcm16WavFixture} from './wav-fixture';

export async function prepareHalfRateAudio(page:Page){
 await page.evaluate(()=>{
  const Base=window.AudioContext,sources:AudioBufferSourceNode[]=[],contexts:AudioContext[]=[];
  Reflect.set(window,'rateSources',sources);Reflect.set(window,'rateContexts',contexts);
  window.AudioContext=class extends Base{
   constructor(options?:AudioContextOptions){super(options);contexts.push(this);}
   override createBufferSource(){const source=super.createBufferSource();sources.push(source);return source;}
  };
 });
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview audio...',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Preview audio',exact:true});
 await expect(dialog.getByLabel('Audio output sample rate').locator('option[value="22050"]')).toHaveCount(1);
 const bytes=pcm16WavFixture([Array.from({length:44100},(_,i)=>Math.round(16384*Math.sin(2*Math.PI*441*i/44100)))],44100);
 await dialog.getByLabel('PCM16 WAV file').setInputFiles({name:'tone.wav',mimeType:'audio/wav',buffer:Buffer.from(bytes)});
 await dialog.getByLabel('Audio range last frame').fill('24');
 await dialog.getByLabel('Audio output sample rate').selectOption('22050');
 await dialog.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 await dialog.getByRole('button',{name:'Play audio',exact:true}).click();
 const actual=await page.evaluate(()=>{
  const buffer=(Reflect.get(window,'rateSources') as AudioBufferSourceNode[]).at(-1)!.buffer!,data=buffer.getChannelData(0);
  let error=0;for(let i=32;i<data.length-32;i++)error=Math.max(error,Math.abs(data[i]-.5*Math.sin(2*Math.PI*441*i/22050)));
  return {rate:buffer.sampleRate,frames:buffer.length,channels:buffer.numberOfChannels,error};
 });
 expect(actual).toMatchObject({rate:22050,frames:22050,channels:1});expect(actual.error).toBeLessThan(.002);
 await dialog.getByRole('button',{name:'Stop audio',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'rateContexts') as AudioContext[]).map(context=>context.state))).toEqual(['closed']);
 return dialog;
}
