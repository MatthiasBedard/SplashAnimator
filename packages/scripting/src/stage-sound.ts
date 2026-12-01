import type { ScriptLibraryItem } from './stage-library';
import type { ScriptState, ScriptValue } from './timeline';

export const scriptSoundKey = '$splashSound';
export const MAX_SCRIPT_SOUND_CUES = 256;
export type ScriptSoundCue = {tick:number; value:ScriptValue};
type PlayingSound = [assetId:string, tick:number, offsetSamples:number, gain:number];
export type ScriptSound = PlayingSound | [...PlayingSound, paused:true] | [...PlayingSound, paused:boolean, totalPlays:number] | [...PlayingSound, paused:boolean, totalPlays:1, loop:true];
export type SoundItem = Extract<ScriptLibraryItem,{kind:'audio'}>;

/** Legacy single voices remain valid; named voices share one bounded snapshot. */
export function readScriptSounds(value:unknown,assets:ReadonlyMap<string,SoundItem>,read=readScriptSound):Map<string,ScriptSound> {
  if(value===undefined)return new Map();
  if(Array.isArray(value))return new Map([['',read(value,assets)!]]);
  if(!value||typeof value!=='object'||Object.keys(value).some(key=>key!=='voices'&&key!=='masterGain'))throw Error('Invalid script sound channels.');
  const master=Object.getOwnPropertyDescriptor(value,'masterGain');
  if(master&&(typeof master.value!=='number'||!Number.isFinite(master.value)||master.value<0||master.value>1))throw Error('Script master volume must be from 0 to 1.');
  const entries=Object.getOwnPropertyDescriptor(value,'voices')?.value;
  if(!Array.isArray(entries)||entries.length>8)throw Error('Script sound supports at most 8 channels.');
  const result=new Map<string,ScriptSound>();
  for(let i=0;i<entries.length;i++){
    const pair=Object.getOwnPropertyDescriptor(entries,i)?.value;
    if(!Array.isArray(pair)||pair.length!==2)throw Error('Invalid script sound channel.');
    const name=Object.getOwnPropertyDescriptor(pair,0)?.value,voice=Object.getOwnPropertyDescriptor(pair,1)?.value;
    if(typeof name!=='string'||!/^([A-Za-z][A-Za-z0-9_]{0,31})?$/.test(name)||result.has(name))throw Error('Invalid or duplicate script sound channel name.');
    const sound=read(voice,assets);
    if(!sound)throw Error('Missing script sound channel voice.');
    result.set(name,sound);
  }
  return result;
}

export function createScriptSoundChannels(state:ScriptState,key:string,assets:ReadonlyMap<string,SoundItem>,tick:number,fps:number,
  read:typeof readScriptSound,position:typeof scriptSoundPosition,readMany:typeof readScriptSounds,create:typeof createScriptSound) {
  function masterVolume(){
    readMany(state[key],assets,read);
    const value=state[key];
    return value&&typeof value==='object'&&!Array.isArray(value)?Number(Object.getOwnPropertyDescriptor(value,'masterGain')?.value??1):1;
  }
  function publish(voices:Map<string,ScriptSound>,gain:number){
    if(gain===1&&!voices.size)delete state[key];
    else if(gain===1&&voices.size===1&&voices.has(''))state[key]=voices.get('')!;
    else state[key]={voices:[...voices].sort(([a],[b])=>a<b?-1:a>b?1:0),...(gain!==1?{masterGain:gain}:{})};
  }
  function channel(name:string) {
    function invoke(method:keyof ReturnType<typeof createScriptSound>,args:unknown[]) {
      const voices=readMany(state[key],assets,read),before=voices.get(name);
      const detached:ScriptState=before?{voice:before}:{};
      const api=create(detached,'voice',assets,tick,fps,read,position);
      const result=Reflect.apply(api[method],api,args);
      const after=read(detached.voice,assets);
      if(JSON.stringify(before)!==JSON.stringify(after)){
        if(after)voices.set(name,after);else voices.delete(name);
        if(voices.size>8)throw Error('Script sound supports at most 8 channels.');
        publish(voices,masterVolume());
      }
      return result;
    }
    const sample=create({},'voice',assets,tick,fps,read,position);
    return Object.freeze(Object.fromEntries(Object.keys(sample).map(method=>[method,(...args:unknown[])=>invoke(method as keyof typeof sample,args)]))) as ReturnType<typeof createScriptSound>;
  }
  function changeAll(action:'pause'|'resume'){
    const voices=readMany(state[key],assets,read),gain=masterVolume();let changed=0;
    for(const [name,sound] of voices){
      const detached:ScriptState={voice:sound},api=create(detached,'voice',assets,tick,fps,read,position);
      if(api.status()!==(action==='pause'?'playing':'paused'))continue;
      api[action]();voices.set(name,read(detached.voice,assets)!);changed++;
    }
    if(changed)publish(voices,gain);
    return changed;
  }
  function playEvent(link: string, offsetSamples = 0, gain = 1, totalPlays = 1): string {
    const asset=[...assets.values()].find(item=>item.link===link);
    if(typeof link!=='string'||!asset)throw Error('This sound link is unavailable in the script preview.');
    if (typeof offsetSamples === 'number' && offsetSamples >= asset.frames) throw Error('Script sound requires a valid sample offset and gain from 0 to 1.');
    const firstPass: PlayingSound = [asset.id, tick + 1, offsetSamples, gain];
    const next = read(totalPlays === 1 ? firstPass : [...firstPass, false, totalPlays], assets)!;
    const voices = readMany(state[key], assets, read);
    for(const [name,sound] of voices)if(!sound[6]&&position(sound,tick,fps,assets.get(sound[0])!)>=assets.get(sound[0])!.frames*(sound[5]??1))voices.delete(name);
    if(voices.size>=8)throw Error('Script sound supports at most 8 channels.');
    let name='';for(let i=1;i<=8;i++)if(!voices.has('event'+i)){name='event'+i;break;}
    voices.set(name,next);publish(voices,masterVolume());return name;

  }
  return Object.freeze({...channel(''),channel(name:string){
    if(typeof name!=='string'||!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(name))throw Error('Use a sound channel name with 1–32 letters, digits or underscores, starting with a letter.');
    return channel(name);
  },playEvent,startLink(link:string,offsetSamples=0,gain=1):boolean {
    const asset=[...assets.values()].find(item=>item.link===link);
    if(typeof link!=='string'||!asset)throw Error('This sound link is unavailable in the script preview.');
    if(offsetSamples===asset.frames)throw Error('Script sound requires a valid sample offset and gain from 0 to 1.');
    read([asset.id,tick+1,offsetSamples,gain],assets);
    const voices=readMany(state[key],assets,read);
    for(const sound of voices.values())if(sound[0]===asset.id&&(sound[6]||position(sound,tick,fps,asset)<asset.frames*(sound[5]??1)))return false;
    playEvent(link,offsetSamples,gain);return true;
  },stopLink(link:string):number {
    const asset=[...assets.values()].find(item=>item.link===link);
    if(typeof link!=='string'||!asset)throw Error('This sound link is unavailable in the script preview.');
    const voices=readMany(state[key],assets,read);let stopped=0;
    for(const [name,sound] of voices)if(sound[0]===asset.id){voices.delete(name);stopped++;}
    if(stopped)publish(voices,masterVolume());
    return stopped;
  },pauseAll(){return changeAll('pause');},resumeAll(){return changeAll('resume');},stopAll(){publish(new Map(),masterVolume());},masterVolume,setMasterVolume(gain:number){
    if(typeof gain!=='number'||!Number.isFinite(gain)||gain<0||gain>1)throw Error('Script master volume must be from 0 to 1.');
    publish(readMany(state[key],assets,read),gain);
  }});
}

/** Validated gain-only changes retain the original sample clock and pause state. */
export function sameScriptSoundOrigin(a:ScriptSound|undefined,b:ScriptSound|undefined):boolean {
  return !!a&&!!b&&a[0]===b[0]&&a[1]===b[1]&&a[2]===b[2]&&a[4]===b[4]&&a[5]===b[5]&&a[6]===b[6];
}

export function readScriptSound(value: unknown, assets: ReadonlyMap<string,SoundItem>): ScriptSound | undefined {
  if (value===undefined) return undefined;
  if (!Array.isArray(value) || (value.length!==4 && value.length!==5 && value.length!==6 && value.length!==7)) throw Error('Invalid script sound state.');
  const [id,tick,offset,gain,paused,plays,loop]=[0,1,2,3,4,5,6].map(index=>Object.getOwnPropertyDescriptor(value,index)?.value);
  if (value.length===5 && paused!==true) throw Error('Invalid script sound pause state.');
  if(value.length>=6&&(typeof paused!=='boolean'||!Number.isInteger(plays)||plays<1||plays>10000))throw Error('Script sound total plays must be an integer from 1 to 10000.');
  if(value.length===7&&(loop!==true||plays!==1))throw Error('Invalid script sound loop state.');
  const asset=typeof id==='string' ? assets.get(id) : undefined;
  if (!asset) throw Error('This sound is unavailable in the script preview.');
  if (!Number.isSafeInteger(tick) || tick<0 || !Number.isSafeInteger(offset) || offset<0 ||
      (!loop&&offset>asset.frames*(plays??1)) || typeof gain!=='number' || !Number.isFinite(gain) || gain<0 || gain>1)
    throw Error('Script sound requires a valid sample offset and gain from 0 to 1.');
  return value.length===7 ? [id,tick,offset,gain,paused,1,true] : value.length===6 ? [id,tick,offset,gain,paused,plays] : paused ? [id,tick,offset,gain,true] : [id,tick,offset,gain];
}

export function scriptSoundPosition(sound: ScriptSound, tick: number, fps: number, asset: SoundItem) {
  if (sound[4]) return sound[2];
  return Math.min(sound[6]?Number.MAX_SAFE_INTEGER:asset.frames*(sound[5]??1),sound[2]+Math.floor((Math.max(0,tick-sound[1])*asset.sampleRate)/fps));
}

export function createScriptSound(
  state: ScriptState, key: string, assets: ReadonlyMap<string,SoundItem>, tick: number, fps: number,
  read: typeof readScriptSound, position: typeof scriptSoundPosition,
) {
  const links=new Map([...assets.values()].map(asset=>[asset.link,asset]));
  const current=()=>read(state[key],assets);
  const finiteSamples=(sound:ScriptSound)=>assets.get(sound[0])!.frames*(sound[5]??1);
  function active() {
    const sound=current();
    if(!sound)throw Error('Select a linked sound before changing playback.');
    return sound;
  }
  function update(sound:ScriptSound,origin:number,offset:number,gain:number,paused:boolean) {
    const entry:ScriptSound=sound.length===7?[sound[0],origin,offset,gain,paused,1,true]:sound.length===6?[sound[0],origin,offset,gain,paused,sound[5]]:paused?[sound[0],origin,offset,gain,true]:[sound[0],origin,offset,gain];
    state[key]=read(entry,assets)!;
  }
  return Object.freeze({
    status(): 'stopped'|'playing'|'paused'|'ended' {
      const sound=current();
      if(!sound)return 'stopped';
      if(!sound[6]&&position(sound,tick,fps,assets.get(sound[0])!)>=finiteSamples(sound))return 'ended';
      return sound[4]?'paused':'playing';
    },
    play(link:string, offsetSamples=0, gain=1) {
      const asset=links.get(link);
      if (!asset) throw Error('This sound link is unavailable in the script preview.');
      if (offsetSamples===asset.frames) throw Error('Script sound requires a valid sample offset and gain from 0 to 1.');
      state[key]=read([asset.id,tick+1,offsetSamples,gain],assets)!;
    },
    start(link:string,offsetSamples=0,gain=1):boolean {
      const asset=links.get(link);
      if(!asset)throw Error('This sound link is unavailable in the script preview.');
      if(offsetSamples===asset.frames)throw Error('Script sound requires a valid sample offset and gain from 0 to 1.');
      const next=read([asset.id,tick+1,offsetSamples,gain],assets)!,sound=current();
      if(sound&&sound[0]===asset.id&&(sound[6]||position(sound,tick,fps,asset)<finiteSamples(sound)))return false;
      state[key]=next;return true;
    },
    playRepeated(link:string,totalPlays:number,gain=1) {
      const asset=links.get(link);
      if(!asset)throw Error('This sound link is unavailable in the script preview.');
      state[key]=read([asset.id,tick+1,0,gain,false,totalPlays],assets)!;
    },
    playLooped(link:string,gain=1) {
      const asset=links.get(link);
      if(!asset)throw Error('This sound link is unavailable in the script preview.');
      state[key]=read([asset.id,tick+1,0,gain,false,1,true],assets)!;
    },
    stop(){delete state[key];},
    setVolume(gain:number){
      const sound=active();
      update(sound,sound[1],sound[2],gain,!!sound[4]);
    },
    pause(){
      const sound=active();
      if(sound[4])return;
      update(sound,tick+1,position(sound,tick,fps,assets.get(sound[0])!),sound[3],true);
    },
    resume(){
      const sound=active();
      if(!sound[4]||!sound[6]&&sound[2]===finiteSamples(sound))return;
      update(sound,tick+1,sound[2],sound[3],false);
    },
    seekSamples(offsetSamples:number){
      const sound=active();
      update(sound,tick+1,offsetSamples,sound[3],!!sound[4]);
    },
    seekSeconds(seconds:number){
      const sound=active(),asset=assets.get(sound[0])!;
      if(!Number.isFinite(seconds)||seconds<0||seconds>(sound[6]?Number.MAX_SAFE_INTEGER:finiteSamples(sound))/asset.sampleRate)
        throw Error('Choose a sound position in seconds inside the playback duration.');
      update(sound,tick+1,Math.round(seconds*asset.sampleRate),sound[3],!!sound[4]);
    },
    positionSeconds(){
      const sound=current();
      if(!sound)return undefined;
      const asset=assets.get(sound[0])!;
      return position(sound,tick,fps,asset)/asset.sampleRate;
    },
    positionSamples() {
      const sound=current();
      return sound ? position(sound,tick,fps,assets.get(sound[0])!) : undefined;
    },
    durationSamples() {
      const sound = current();
      return sound && !sound[6] ? finiteSamples(sound) : undefined;
    },
    durationSeconds() {
      const sound = current();
      return sound && !sound[6] ? finiteSamples(sound) / assets.get(sound[0])!.sampleRate : undefined;
    },
  });
}
