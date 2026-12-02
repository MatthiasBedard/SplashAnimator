import {readFile} from 'node:fs/promises';
import {expect,type Page} from '@playwright/test';
import {pcm16WavFixture} from './wav-fixture';

export async function prepareHalfRateAudio(page:Page){
 await page.evaluate(()=>{
  Reflect.set(window,'showSaveFilePicker',async()=>({createWritable:async()=>{const chunks:number[]=[];return new WritableStream<Uint8Array>({write(bytes){chunks.push(...bytes);},close(){Reflect.set(window,'precisionSaved',chunks);}});}}));
  const Base=window.AudioContext,sources:AudioBufferSourceNode[]=[],contexts:AudioContext[]=[],gains:GainNode[]=[];
  Reflect.set(window,'rateGains',gains);Reflect.set(window,'rateStarts',0);
  Reflect.set(window,'rateSources',sources);Reflect.set(window,'rateContexts',contexts);
  window.AudioContext=class extends Base{
   constructor(options?:AudioContextOptions){super(options);contexts.push(this);}
   override createGain(){const gain=super.createGain();gains.push(gain);return gain;}
   override resume(){if(Reflect.get(window,'holdRateResume'))return new Promise<void>(resolve=>Reflect.set(window,'releaseRateResume',resolve));return super.resume();}
   override createBufferSource(){const source=super.createBufferSource(),start=source.start.bind(source);source.start=(...args:[number?,number?,number?])=>{Reflect.set(window,'rateStarts',Reflect.get(window,'rateStarts')+1);start(...args);};sources.push(source);return source;}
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
 await dialog.getByLabel('Audio seek frame',{exact:true}).fill('7');await dialog.getByRole('button',{name:'Seek audio and pause',exact:true}).click();
 await dialog.getByRole('button',{name:'Audition current frame',exact:true}).press('Enter');
 await expect(dialog.getByRole('status')).toHaveText('Frame audition ended.');
 const frame=await page.evaluate(()=>{const sources=Reflect.get(window,'rateSources') as AudioBufferSourceNode[],full=sources[0].buffer!,short=sources.at(-1)!.buffer!;const start=Math.round(6*22050/24),end=Math.round(7*22050/24);let error=0;short.getChannelData(0).forEach((sample,i)=>error=Math.max(error,Math.abs(sample-full.getChannelData(0)[start+i])));return {frames:short.length,expected:end-start,loop:sources.at(-1)!.loop,error};});
 expect(frame.frames).toBe(frame.expected);expect(frame.loop).toBe(false);expect(frame.error).toBe(0);
 await expect(dialog.getByLabel('Audio playback position')).toContainText('Audio frame 7 of');
 await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'rateContexts') as AudioContext[]).map(context=>context.state))).toEqual(['closed','closed']);
 await dialog.getByLabel('Mute preview',{exact:true}).check();await dialog.getByLabel('Loop prepared range',{exact:true}).check();
 await dialog.getByRole('button',{name:'Audition current frame',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Frame audition ended.');
 expect(await page.evaluate(()=>(Reflect.get(window,'rateGains') as GainNode[]).at(-1)!.gain.value)).toBe(0);
 expect(await page.evaluate(()=>(Reflect.get(window,'rateSources') as AudioBufferSourceNode[]).at(-1)!.loop)).toBe(false);
 await page.evaluate(()=>Reflect.set(window,'holdRateResume',true));await dialog.getByRole('button',{name:'Audition current frame',exact:true}).click();
 await expect(dialog.getByRole('status')).toHaveText('Starting frame audition...');
 await dialog.getByRole('button',{name:'Seek audio and pause',exact:true}).click();
 await page.evaluate(()=>{Reflect.set(window,'holdRateResume',false);Reflect.get(window,'releaseRateResume')();});
 await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'rateContexts') as AudioContext[]).every(context=>context.state==='closed'))).toBe(true);
 expect(await page.evaluate(()=>Reflect.get(window,'rateStarts'))).toBe(3);
 await expect(dialog.getByRole('status')).toHaveText('Audio seeked and paused.');
 await dialog.getByLabel('Mute preview',{exact:true}).uncheck();
 await dialog.getByLabel('Audio seek frame',{exact:true}).fill('7');await dialog.getByRole('button',{name:'Seek audio and pause',exact:true}).click();
 await dialog.getByLabel('Audition while seeking',{exact:true}).check();
 const position=dialog.getByLabel('Audio position (seek and pause)',{exact:true});
 await position.press('ArrowRight');await expect(dialog.getByRole('status')).toHaveText('Frame audition ended.');
 expect(await page.evaluate(()=>Reflect.get(window,'rateStarts'))).toBe(4);
 const scrub=await page.evaluate(()=>{const sources=Reflect.get(window,'rateSources') as AudioBufferSourceNode[],full=sources[0].buffer!,short=sources.at(-1)!.buffer!,start=Math.round(7*22050/24),end=Math.round(8*22050/24);let error=0;short.getChannelData(0).forEach((sample,i)=>error=Math.max(error,Math.abs(sample-full.getChannelData(0)[start+i])));return {frames:short.length,expected:end-start,error,gain:(Reflect.get(window,'rateGains') as GainNode[]).at(-1)!.gain.value};});
 expect(scrub).toEqual({frames:scrub.expected,expected:scrub.expected,error:0,gain:1});
 const bounds=await position.boundingBox();if(!bounds)throw Error('Audio seek slider missing.');
 await position.click({position:{x:bounds.width*.6,y:bounds.height/2}});await expect(dialog.getByRole('status')).toHaveText('Frame audition ended.');
 expect(await page.evaluate(()=>Reflect.get(window,'rateStarts'))).toBe(5);
 await page.evaluate(()=>Reflect.set(window,'holdRateResume',true));await position.press('ArrowLeft');
 await expect(dialog.getByRole('status')).toHaveText('Starting frame audition...');
 await dialog.getByLabel('Audition while seeking',{exact:true}).uncheck();await position.press('ArrowRight');
 await page.evaluate(()=>{Reflect.set(window,'holdRateResume',false);Reflect.get(window,'releaseRateResume')();});
 await expect(dialog.getByRole('status')).toHaveText('Audio seeked and paused.');expect(await page.evaluate(()=>Reflect.get(window,'rateStarts'))).toBe(5);
 await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'rateContexts') as AudioContext[]).every(context=>context.state==='closed'))).toBe(true);
 return dialog;
}

export async function verifyPcm24Export(page:Page){
 const dialog=page.getByRole('dialog',{name:'Preview audio',exact:true});
 await dialog.getByLabel('WAV export precision',{exact:true}).selectOption('24');
 await dialog.getByRole('button',{name:'Save prepared WAV to file...',exact:true}).click();
 await expect(dialog.getByRole('status')).toHaveText('WAV file saved. PCM24 quantization; no dithering.');
 const saved=await page.evaluate(async()=>{
  const bytes=Uint8Array.from(Reflect.get(window,'precisionSaved') as number[]),v=new DataView(bytes.buffer),context=new OfflineAudioContext(1,1,22050),decoded=await context.decodeAudioData(bytes.slice().buffer),source=(Reflect.get(window,'rateSources') as AudioBufferSourceNode[])[0].buffer!.getChannelData(0);let error=0;
  decoded.getChannelData(0).forEach((sample,i)=>error=Math.max(error,Math.abs(sample-source[i])));
  return {bits:v.getUint16(34,true),size:bytes.length,data:v.getUint32(40,true),rate:decoded.sampleRate,frames:decoded.length,error,bytes:[...bytes]};
 });
 expect(saved).toMatchObject({bits:24,size:66194,data:66150,rate:22050,frames:22050});expect(saved.error).toBeLessThanOrEqual(1/8388608);
 await dialog.getByLabel('WAV export precision',{exact:true}).selectOption('16');return saved.bytes;
}

export async function verifyPcm24Selection(page:Page,full:number[]){
 const dialog=page.getByRole('dialog',{name:'Preview audio',exact:true});
 await dialog.getByLabel('Audio range first frame',{exact:true}).fill('8');await dialog.getByLabel('Audio range last frame',{exact:true}).fill('8');
 await dialog.getByLabel('WAV export precision',{exact:true}).selectOption('24');
 await expect(dialog.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();
 await dialog.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 await dialog.getByRole('button',{name:'Save prepared WAV to file...',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('WAV file saved. PCM24 quantization; no dithering.');
 const selected=await page.evaluate(async full=>{
  const bytes=Uint8Array.from(Reflect.get(window,'precisionSaved') as number[]),view=new DataView(bytes.buffer),context=new OfflineAudioContext(1,1,22050);
  const [whole,part]=await Promise.all([context.decodeAudioData(Uint8Array.from(full).buffer),context.decodeAudioData(bytes.slice().buffer)]);
  const start=Math.round(7*22050/24),end=Math.round(8*22050/24);let error=0;
  part.getChannelData(0).forEach((sample,i)=>error=Math.max(error,Math.abs(sample-whole.getChannelData(0)[start+i])));
  return {bytes:[...bytes],bits:view.getUint16(34,true),size:bytes.length,data:view.getUint32(40,true),frames:part.length,rate:part.sampleRate,pad:bytes.at(-1),error,start,end};
 },full);
 expect(selected).toMatchObject({bits:24,size:2802,data:2757,frames:919,rate:22050,pad:0,error:0,start:6431,end:7350});
 expect(selected.bytes.slice(44,44+selected.data)).toEqual(full.slice(44+selected.start*3,44+selected.end*3));
 return selected.bytes;
}

export async function verifyPcm8Export(page:Page,full?:number[]){
 const dialog=page.getByRole('dialog',{name:'Preview audio',exact:true});
 await dialog.getByLabel('WAV export precision',{exact:true}).selectOption('8');
 await dialog.getByRole('button',{name:'Save prepared WAV to file...',exact:true}).click();
 await expect(dialog.getByRole('status')).toHaveText('WAV file saved. PCM8 quantization; no dithering.');
 const saved=await page.evaluate(async full=>{
  const bytes=Uint8Array.from(Reflect.get(window,'precisionSaved') as number[]),v=new DataView(bytes.buffer),context=new OfflineAudioContext(1,1,22050),decoded=await context.decodeAudioData(bytes.slice().buffer);
  const source=full?(await context.decodeAudioData(Uint8Array.from(full).buffer)).getChannelData(0):(Reflect.get(window,'rateSources') as AudioBufferSourceNode[])[0].buffer!.getChannelData(0);
  const start=full?6431:0;let error=0;
  decoded.getChannelData(0).forEach((sample,i)=>error=Math.max(error,Math.abs(sample-source[start+i])));
  return {bytes:[...bytes],bits:v.getUint16(34,true),size:bytes.length,data:v.getUint32(40,true),frames:decoded.length,rate:decoded.sampleRate,pad:bytes.at(-1),error};
 },full);
 if(full){expect(saved).toMatchObject({bits:8,size:964,data:919,frames:919,rate:22050,pad:0,error:0});expect(saved.bytes.slice(44,963)).toEqual(full.slice(44+6431,44+7350));}
 else {expect(saved).toMatchObject({bits:8,size:22094,data:22050,frames:22050,rate:22050});expect(saved.error).toBeLessThanOrEqual(1/128);await verifyExportPrecisionListening(page,saved.bytes);}
 return saved.bytes;
}

async function verifyExportPrecisionListening(page:Page,bytes:number[]){
 const dialog=page.getByRole('dialog',{name:'Preview audio',exact:true}),quality=dialog.getByLabel('Listen at WAV export precision',{exact:true}),precision=dialog.getByLabel('WAV export precision',{exact:true});
 await expect(quality).not.toBeChecked();await quality.check();await dialog.getByRole('button',{name:'Play audio',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Playing audio.');
 const compare=async(start:number)=>page.evaluate(({bytes,start})=>{const buffer=(Reflect.get(window,'rateSources') as AudioBufferSourceNode[]).at(-1)!.buffer!;let error=0;buffer.getChannelData(0).forEach((sample,i)=>error=Math.max(error,Math.abs(sample-(bytes[44+start+i]-128)/128)));return {error,frames:buffer.length};},{bytes,start});
 expect(await compare(0)).toEqual({error:0,frames:22050});
 await precision.selectOption('24');await expect(dialog.getByRole('button',{name:'Play audio',exact:true})).toBeEnabled();
 await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'rateContexts') as AudioContext[]).every(context=>context.state==='closed'))).toBe(true);
 await precision.selectOption('8');await dialog.getByLabel('Audio seek frame',{exact:true}).fill('8');await dialog.getByRole('button',{name:'Seek audio and pause',exact:true}).click();
 await dialog.getByRole('button',{name:'Audition current frame',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Frame audition ended.');expect(await compare(6431)).toEqual({error:0,frames:919});
 const starts=await page.evaluate(()=>Reflect.get(window,'rateStarts'));await page.evaluate(()=>Reflect.set(window,'holdRateResume',true));await dialog.getByRole('button',{name:'Play audio',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Starting audio...');
 await quality.uncheck();await page.evaluate(()=>{Reflect.set(window,'holdRateResume',false);Reflect.get(window,'releaseRateResume')();});
 expect(await page.evaluate(()=>Reflect.get(window,'rateStarts'))).toBe(starts);
 await dialog.getByRole('button',{name:'Play audio',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Playing audio.');
 expect(await page.evaluate(()=>{const sources=Reflect.get(window,'rateSources') as AudioBufferSourceNode[];return sources.at(-1)!.buffer!.getChannelData(0).every((value,i)=>value===sources[0].buffer!.getChannelData(0)[i]);})).toBe(true);
 await dialog.getByRole('button',{name:'Stop audio',exact:true}).click();await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'rateContexts') as AudioContext[]).every(context=>context.state==='closed'))).toBe(true);
 await dialog.getByRole('button',{name:'Save prepared WAV to file...',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('WAV file saved. PCM8 quantization; no dithering.');expect(await page.evaluate(()=>Reflect.get(window,'precisionSaved'))).toEqual(bytes);
}

export async function verifyQuarterRateAudio(page:Page){
 const dialog=page.getByRole('dialog',{name:'Preview audio',exact:true});
 await expect(dialog.getByLabel('Audio output sample rate').locator('option[value="11025"]')).toHaveCount(1);
 await dialog.getByLabel('Audio range first frame',{exact:true}).fill('1');await dialog.getByLabel('Audio range last frame',{exact:true}).fill('24');
 await dialog.getByLabel('Audio output sample rate').selectOption('11025');await dialog.getByLabel('WAV export precision',{exact:true}).selectOption('16');
 await expect(dialog.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();
 await dialog.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 await dialog.getByRole('button',{name:'Play audio',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Playing audio.');
 const tone=await page.evaluate(()=>{const buffer=(Reflect.get(window,'rateSources') as AudioBufferSourceNode[]).at(-1)!.buffer!,samples=buffer.getChannelData(0);let error=0;for(let i=32;i<samples.length-32;i++)error=Math.max(error,Math.abs(samples[i]-.5*Math.sin(2*Math.PI*441*i/11025)));return {rate:buffer.sampleRate,frames:buffer.length,error};});
 expect(tone).toMatchObject({rate:11025,frames:11025});expect(tone.error).toBeLessThan(.002);
 await dialog.getByRole('button',{name:'Stop audio',exact:true}).click();
 const save=async()=>{await dialog.getByRole('button',{name:'Save prepared WAV to file...',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('WAV file saved. PCM16 quantization; no dithering.');return page.evaluate(()=>Reflect.get(window,'precisionSaved') as number[]);};
 const full=await save();expect(full.length).toBe(22094);
 await dialog.getByLabel('Audio range first frame',{exact:true}).fill('8');await dialog.getByLabel('Audio range last frame',{exact:true}).fill('8');await dialog.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 const selected=await save();expect(selected.length).toBe(962);expect(selected.slice(44)).toEqual(full.slice(44+3216*2,44+3675*2));
 const decoded=await page.evaluate(async({full,selected})=>{const context=new OfflineAudioContext(1,1,11025),whole=await context.decodeAudioData(Uint8Array.from(full).buffer),part=await context.decodeAudioData(Uint8Array.from(selected).buffer);let error=0;part.getChannelData(0).forEach((v,i)=>error=Math.max(error,Math.abs(v-whole.getChannelData(0)[3216+i])));return {rate:whole.sampleRate,full:whole.length,selected:part.length,error};},{full,selected});
 expect(decoded).toEqual({rate:11025,full:11025,selected:459,error:0});return {full,selected};
}

export async function verifyHighPrecisionWav(page: Page, floating: boolean, full?: Uint8Array) {
 const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
 const precision = dialog.getByLabel('WAV export precision', { exact: true });
 const choice = floating ? 'float32' : '32';
 await expect(precision.locator(`option[value="${choice}"]`)).toHaveCount(1);
 await precision.selectOption(choice);
 await dialog.getByRole('button', { name: 'Save prepared WAV to file...', exact: true }).click();
 await expect(dialog.getByRole('status')).toHaveText(floating ? 'WAV file saved. 32-bit floating-point samples.' : 'WAV file saved. PCM32 quantization; no dithering.');
 const download = page.waitForEvent('download');
 await dialog.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
 const output = await (await download).path();
 const bytes = Uint8Array.from(await page.evaluate(() => Reflect.get(window, 'precisionSaved') as number[]));
 expect(new Uint8Array(await readFile(output!))).toEqual(bytes);
 const header = new DataView(bytes.buffer);
 const frames = full ? 919 : 22050;
 const firstByte = floating ? 58 : 44;
 expect([header.getUint16(20, true), header.getUint16(34, true), header.getUint32(24, true), header.getUint32(firstByte - 4, true), bytes.length])
  .toEqual([floating ? 3 : 1, 32, 22050, frames * 4, firstByte + frames * 4]);
 if (floating) {
  expect(Buffer.from(bytes.subarray(38, 42)).toString('ascii')).toBe('fact');
  expect(header.getUint32(46, true)).toBe(frames);
 }
 const samples = await page.evaluate(() => Array.from((Reflect.get(window, 'rateSources') as AudioBufferSourceNode[])[0].buffer!.getChannelData(0)));
 const start = full ? 6431 : 0;
 const audition = dialog.getByLabel('Listen at WAV export precision', { exact: true });
 await audition.check();
 await dialog.getByRole('button', { name: 'Play audio', exact: true }).click();
 await expect(dialog.getByRole('status')).toHaveText('Playing audio.');
 const played = await page.evaluate(() => Array.from((Reflect.get(window, 'rateSources') as AudioBufferSourceNode[]).at(-1)!.buffer!.getChannelData(0)));
 await dialog.getByRole('button', { name: 'Stop audio', exact: true }).click();
 await audition.uncheck();
 expect(played).toHaveLength(frames);
 const mismatch = played.findIndex((value, i) => {
  const expected = samples[start + i];
  const offset = firstByte + i * 4;
  if (floating) return header.getFloat32(offset, true) !== expected || value !== expected;
  const sample = Math.min(2147483647, Math.max(-2147483648, Math.round(expected * 2147483648)));
  return header.getInt32(offset, true) !== sample || value !== Math.fround(sample / 2147483648);
 });
 expect(mismatch, 'first high-precision WAV file or audition mismatch').toBe(-1);
 if (full) expect(bytes.subarray(firstByte)).toEqual(full.subarray(firstByte + start * 4, firstByte + (start + frames) * 4));
 await precision.selectOption('16');
 return { bytes, reference: new Uint8Array(Float32Array.from(samples).buffer) };
}
