import type {SoundItem} from '../../../packages/scripting/src/stage-sound';
import {readScriptSounds,scriptSoundPosition,scriptSoundKey} from '../../../packages/scripting/src/stage-sound';
import type {ScriptState} from '../../../packages/scripting/src/timeline';
import {decodePcm16Wav} from '../../../packages/audio/src/wav';

export type PackedScriptSound={item:SoundItem;bytes:string};

/** Self-contained published playback: no fetch, worker URL or dynamic import. */
export function createStandaloneScriptSound(packed:readonly PackedScriptSound[]){
  const assets=new Map(packed.map(value=>[value.item.id,value.item]));
  const files=new Map(packed.map(value=>[value.item.id,value.bytes]));
  if(packed.length>256||assets.size!==packed.length||packed.reduce((sum,value)=>sum+value.bytes.length,0)>32*1024*1024||
      packed.reduce((sum,value)=>sum+value.item.frames*value.item.channels*4,0)>128*1024*1024)throw Error('Published sound exceeds its source budget.');
  let context:AudioContext|undefined,closed=false;
  let activationRequested = false;
  const buffers=new Map<string,AudioBuffer>();
  let voices:{source:AudioBufferSourceNode;gain:GainNode}[]=[];
  function stop(){for(const voice of voices){voice.source.onended=null;try{voice.source.stop();}catch{/* Already ended. */}voice.source.disconnect();voice.gain.disconnect();}voices=[];}
  return {
    async activate(){
      if(closed)throw Error('Published sound is closed.');
      const current = context ??= new AudioContext();
      activationRequested = true;
      await current.resume();
      if (closed) throw Error('Published sound is closed.');
      if (!activationRequested) {
        await current.suspend();
        throw Error('Published audio was interrupted.');
      }
      if(current.state!=='running')throw Error('Press a playback control to enable audio.');
    },
    currentTime() {
      if (!context || closed) throw Error('Published audio is not active.');
      return context.currentTime;
    },
    pause(){activationRequested=false;stop();if(context)void context.suspend().catch(()=>{});},
    close(){closed=true;stop();buffers.clear();if(context)void context.close().catch(()=>{});},
    prepare(state:ScriptState,tick:number,fps:number){
      if(!context||context.state!=='running'||closed)throw Error('Published audio is not active.');
      const selected=readScriptSounds(state[scriptSoundKey],assets);
      const value=state[scriptSoundKey];
      const master=value&&typeof value==='object'&&!Array.isArray(value)?Number(Object.getOwnPropertyDescriptor(value,'masterGain')?.value??1):1;
      const prepared=[...selected.values()].flatMap(sound=>{
        const asset=assets.get(sound[0])!,sample=scriptSoundPosition(sound,tick,fps,asset),end=sound[6]?Infinity:asset.frames*(sound[5]??1);
        if(sound[4]||sample>=end)return [];
        let buffer=buffers.get(asset.id);
        if(!buffer){
          const binary=atob(files.get(asset.id)!);
          const wav=decodePcm16Wav(Uint8Array.from(binary,c=>c.charCodeAt(0)),{maxPcmBytes:asset.frames*asset.channels*4});
          if(wav.frames!==asset.frames||wav.sampleRate!==asset.sampleRate||wav.channels.length!==asset.channels)throw Error('Published WAV metadata mismatch.');
          buffer=context!.createBuffer(asset.channels,asset.frames,asset.sampleRate);
          wav.channels.forEach((channel,index)=>buffer!.copyToChannel(channel as Float32Array<ArrayBuffer>,index));buffers.set(asset.id,buffer);
        }
        return [{buffer,offset:(sample%asset.frames)/asset.sampleRate,duration:(end-sample)/asset.sampleRate,gain:sound[3]*master,loop:!!sound[6]||(sound[5]??1)>1}];
      });
      return ()=>{
        if(closed||context?.state!=='running')throw Error('Published audio was interrupted.');
        const candidate:typeof voices=[];
        try{
          const when = context.currentTime;
          for(const item of prepared){
            const source=context.createBufferSource(),gain=context.createGain();candidate.push({source,gain});
            source.buffer=item.buffer;source.loop=item.loop;source.loopEnd=item.buffer.duration;gain.gain.value=item.gain;
            source.connect(gain);gain.connect(context.destination);
            source.onended=()=>{source.disconnect();gain.disconnect();voices=voices.filter(voice=>voice.source!==source);};
            source.start(when,item.offset);if(Number.isFinite(item.duration))source.stop(when+item.duration);
          }
        }catch(error){for(const voice of candidate){try{voice.source.stop();}catch{/* Not started. */}voice.source.disconnect();voice.gain.disconnect();}throw error;}
        stop();voices=candidate;
      };
    },
  };
}
