<script lang="ts">
  import {onDestroy,tick,untrack} from 'svelte';
  import { license } from './license.svelte';
  import { desktop, saveNativeAudioFile } from './storage';
  import {createAudioPlayback,applyPlaybackPrecision} from '../../../packages/audio/src/playback';
  import type {WavPcmBits} from '../../../packages/audio/src/wav-encode';
  import type {AudioClip,Project} from '../../../packages/document/src';
  import {MAX_AUDIO_FILE_BYTES,MAX_AUDIO_PCM_BYTES} from '../../../packages/document/src/audio-limits';
  import type {AudioClipPreview,AudioPreviewRange} from './editor-state-types';
  import type {mixTimelinePcm} from '../../../packages/audio/src/pcm';
  import {audioExportSampleRates,audioSampleRange,MAX_TIMELINE_MIX_SAMPLES} from '../../../packages/audio/src/pcm';
  import {automaticProjectAudioSampleRate,timelinePlaybackSampleRate} from '../../../packages/audio/src/clip-timing';
  import {sceneSoundtrackClips} from '../../../packages/audio/src/graphic-symbol-audio';
  import {defaultOpusBitrate,opusBitratePresets} from '../../../packages/export-video/src/opus-presets';
  let {fps,duration,preferProjectFiles=false,exportOpus=false,initialRange,sceneSoundtrack=false,movieAudioClips,clipPreview,sourceName,presentationProject,savedProject,loadSaved,followFrame,releaseFrame,draft=false,reduceClipping}:{fps:number;duration:number;preferProjectFiles?:boolean;exportOpus?:boolean;initialRange?:AudioPreviewRange;sceneSoundtrack?:boolean;movieAudioClips?:AudioClip[];clipPreview?:AudioClipPreview;sourceName?:string;presentationProject?:Project;savedProject?:Project;loadSaved?:(path:string,signal:AbortSignal)=>Promise<Blob>;followFrame?:(frame:number)=>void;releaseFrame?:()=>void;draft?:boolean;reduceClipping?:(peak:number)=>void}=$props();
  const audioMetadata=$derived(savedProject&&sceneSoundtrack?{assets:savedProject.assets,audioClips:[...sceneSoundtrackClips(savedProject),...(movieAudioClips??[])]}:savedProject);
  let rangeFirst=$state(1),rangeLast=$state(1),preparedFirst=$state(1),preparedLast=$state(1),rangeInitialized=false;
  $effect(()=>{if(!rangeInitialized){rangeFirst=preparedFirst=seekFrame=currentFrame=clipPreview?.firstFrame??initialRange?.firstFrame??1;rangeLast=preparedLast=clipPreview?.lastFrame??initialRange?.lastFrame??duration;useFolder=(preferProjectFiles||!!sourceName||!!clipPreview||draft)&&!!loadSaved;rangeInitialized=true;}});
  let targetRate=$state(untrack(()=>{
    if(exportOpus&&audioMetadata&&timelinePlaybackSampleRate(audioMetadata,48000)>48000)return 'source';
    return exportOpus||clipPreview?.sampleRate===48000?'48000':'source';
  })),conversionNote=$state('');
  let wavPrecision=$state<WavPcmBits|'float32'>(16);
  let listenAtExportPrecision=$state(false);
  let fadeInMs=$state(0),fadeOutMs=$state(0);
  let outputChannels=$state<'source'|'mono'|'stereo'>('source');
  let useFolder=$state(false),followRoot=$state(false);
  let previewVolume=$state(100),previewMuted=$state(false);
  let previewLoop=$state(false);
  let audibleSeek=$state(false);
  function updatePreviewVolume(){try{playback?.setVolume(previewMuted?0:previewVolume/100);if(auditionGain)auditionGain.gain.value=previewMuted?0:previewVolume/100;}catch(cause){stop();error=String(cause);}}
  let auditioning=$state(false),auditionContext:AudioContext|undefined,auditionSource:AudioBufferSourceNode|undefined,auditionGain:GainNode|undefined;
  function stopAudition(){
    const source=auditionSource,audio=auditionContext;auditionSource=undefined;auditionContext=undefined;auditioning=false;
    if(source){source.onended=null;try{source.stop();}catch{/* Already ended. */}source.disconnect();}
    auditionGain?.disconnect();auditionGain=undefined;if(audio)void audio.close().catch(()=>{});
  }
  async function auditionFrame(){
    const prepared=result,frame=currentFrame;if(!prepared||busy||playing)return;
    stopAudition();error='';let ownedContext:AudioContext|undefined;
    try{
      const whole=audioSampleRange(preparedFirst-1,preparedLast,fps,prepared.sampleRate),part=audioSampleRange(frame-1,frame,fps,prepared.sampleRate);
      if(part.start<whole.start||part.end>whole.end)throw Error('Choose a frame inside the prepared range.');
      const audio=new AudioContext({sampleRate:prepared.sampleRate});ownedContext=audio;auditionContext=audio;auditioning=true;
      const buffer=audio.createBuffer(prepared.channels.length,part.end-part.start,prepared.sampleRate);
      prepared.channels.forEach((channel,index)=>buffer.copyToChannel(channel.slice(part.start-whole.start,part.end-whole.start),index));
      if(listenAtExportPrecision&&wavPrecision!=='float32')applyPlaybackPrecision(buffer,wavPrecision);
      const source=audio.createBufferSource(),gain=audio.createGain();auditionSource=source;auditionGain=gain;
      source.buffer=buffer;gain.gain.value=previewMuted?0:previewVolume/100;source.connect(gain);gain.connect(audio.destination);
      source.onended=()=>{if(auditionSource===source){stopAudition();status='Frame audition ended.';}};
      status='Starting frame audition...';await audio.resume();
      if(!alive||auditionContext!==audio)return;
      if(audio.state!=='running')throw Error('Audio context did not resume.');
      source.start();status='Auditioning current frame.';
    }catch(cause){if(alive&&(!ownedContext||auditionContext===ownedContext)){stopAudition();error=String(cause);status='Frame audition failed.';}}
  }
  let showPresentation=$state(false),presentationFrame=$state<number|null>(null);
  let presentationCanvas=$state<HTMLCanvasElement>();
  let presentation:ReturnType<typeof import('./frame-presentation').createFramePresentation>|undefined,presentationVersion=0;
  let presentationLoading=false,presentationActive=$state(false);
  function clearPresentation(){presentationVersion++;presentationLoading=false;presentationActive=false;presentation?.dispose();presentation=undefined;presentationFrame=null;if(presentationCanvas){presentationCanvas.width=1;presentationCanvas.height=1;}}
  async function renderPresentation(){
    if(!showPresentation||!result||!presentationProject)return;
    const token=presentationVersion;
    try{
      if(!presentation){
        if(presentationLoading)return;presentationLoading=true;presentationActive=true;
        const {createFramePresentation}=await import('./frame-presentation');
        if(!alive||!showPresentation||token!==presentationVersion)return;
        presentation=createFramePresentation($state.snapshot(presentationProject),(frame,pixels)=>{
          if(!alive||!showPresentation||token!==presentationVersion||!presentationCanvas)return;
          const canvas=presentationCanvas;canvas.width=pixels.width;canvas.height=pixels.height;
          const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Presentation canvas unavailable.');ctx.putImageData(pixels,0,0);presentationFrame=frame+1;
        },failure=>{if(alive&&token===presentationVersion){clearPresentation();showPresentation=false;error=String(failure);}});
        presentationLoading=false;
      }
      presentation.request(currentFrame-1);
    }catch(failure){if(alive&&token===presentationVersion){clearPresentation();showPresentation=false;error=String(failure);}}
  }
  const publishFrame=()=>{if(followRoot)followFrame?.(currentFrame-1);void renderPresentation();};
  const referenced=$derived.by(()=>{
    const ids=new Set(audioMetadata?.audioClips?.map(clip=>clip.assetId));
    return audioMetadata?.assets.filter(asset=>ids.has(asset.id))??[];
  });
  const automaticSavedRate=$derived(audioMetadata?automaticProjectAudioSampleRate(audioMetadata):undefined);
  let files=$state.raw<Record<string,File>>({});
  let file=$state<File|null>(null),start=$state(1),gain=$state(1),busy=$state(false),playing=$state(false),status=$state('Choose a PCM16 WAV file.'),error=$state('');
  const selectedRange = $derived(Number.isSafeInteger(rangeFirst) && Number.isSafeInteger(rangeLast) &&
    rangeFirst >= 1 && rangeLast >= rangeFirst && rangeLast <= duration && (rangeFirst > 1 || rangeLast < duration));
  const ready = $derived(savedProject ? referenced.length > 0 &&
    ((useFolder && !!loadSaved) || selectedRange || referenced.every(asset => files[asset.path])) : !!file);
  let result=$state.raw<ReturnType<typeof mixTimelinePcm>|null>(null);
  let job:AbortController|undefined,context:AudioContext|undefined,playback:ReturnType<typeof createAudioPlayback>|undefined,version=0,alive=true,animation:number|undefined;
  let seekFrame=$state(1),currentFrame=$state(1),hasPlayback=$state(false);
  let prepareButton:HTMLButtonElement,cancelButton:HTMLButtonElement,playButton:HTMLButtonElement,
    pauseButton:HTMLButtonElement,stopButton:HTMLButtonElement;
  function followAction(from:HTMLButtonElement,to:HTMLButtonElement){
    if(!alive||document.activeElement!==from)return;
    void tick().then(()=>{
      const active=document.activeElement;
      if(alive&&to.isConnected&&!to.disabled&&(active===from||active===document.body||active===to.closest('dialog')))
        to.focus();
    });
  }
  function stop(){
    stopAudition();
    followAction(pauseButton,playButton);followAction(stopButton,playButton);
    version++;playing=false;releaseFrame?.();clearPresentation();
    if(animation!==undefined)cancelAnimationFrame(animation);animation=undefined;playback?.dispose();playback=undefined;hasPlayback=false;seekFrame=preparedFirst;currentFrame=preparedFirst;
    const old=context;context=undefined;if(old)void old.close().catch(e=>{if(alive)error=String(e);});
  }
  const opusEncodingAvailable=typeof globalThis.AudioEncoder?.isConfigSupported==='function'&&typeof globalThis.AudioData==='function';
  const canEncodeOpus=$derived(opusEncodingAvailable&&result!==null);
  let opusBitrate=$state(defaultOpusBitrate);
  let rejectClipping=$state(false);
  let exporting=$state(false),exportLabel=$state<'WAV'|'Opus'>('WAV');let exportJob:AbortController|undefined;
  function invalidate(){if(!committing){exportJob?.abort(new Error('Audio export cancelled.'));exportJob=undefined;exporting=false;}job?.abort(new Error('Audio preparation cancelled.'));job=undefined;busy=false;stop();result=null;conversionNote='';error='';}
  function select(event:Event){invalidate();file=(event.currentTarget as HTMLInputElement).files?.[0]??null;status=file?'Ready to prepare.':'Choose a PCM16 WAV file.';}
  function selectAsset(path:string,event:Event){invalidate();const selected=(event.currentTarget as HTMLInputElement).files?.[0];const next={...files};if(selected)next[path]=selected;else delete next[path];files=next;status='Select the referenced files, then prepare saved clips.';}
  function cancel(){job?.abort(new Error('Audio preparation cancelled.'));}
  async function prepare(){
    if(committing)return;
    invalidate();const selected=file,selectedFiles={...files},folderLoader=useFolder?loadSaved:undefined;if(!ready)return;
    if(!Number.isSafeInteger(rangeFirst)||!Number.isSafeInteger(rangeLast)||rangeFirst<1||rangeLast<rangeFirst||rangeLast>duration){error='Choose a valid audio range inside the document.';return;}
    const from=rangeFirst-1,to=rangeLast,channelCount=outputChannels==='mono'?1:outputChannels==='stereo'?2:undefined;
    if(!savedProject&&(!Number.isInteger(start)||start<1||start>duration||!Number.isFinite(gain)||gain<0||gain>4)){error='Choose a valid start frame and gain from 0 to 4.';return;}
    if(!savedProject&&selected&&(selected.size<12||selected.size>MAX_AUDIO_FILE_BYTES)){
      error=`WAV file must be between 12 bytes and ${MAX_AUDIO_FILE_BYTES/(1024*1024)} MiB.`;return;
    }
    if(!savedProject&&(!Number.isFinite(fadeInMs)||!Number.isFinite(fadeOutMs)||fadeInMs<0||fadeOutMs<0)){error='Choose nonnegative finite fade durations.';return;}
    const rate=targetRate==='source'?automaticSavedRate:Number(targetRate);
    if(targetRate!=='source'&&!audioExportSampleRates.includes(Number(targetRate))){error='Choose a supported output rate.';return;}
    let conversion='';
    const fadeIn=fadeInMs,fadeOut=fadeOutMs;
    const at=start-1,level=gain,controller=new AbortController();job=controller;busy=true;status='Preparing audio...';
    followAction(prepareButton,cancelButton);
    const deadline=Date.now()+10000,timer=setTimeout(()=>controller.abort(new Error('Audio preparation timed out.')),10000);
    let rejectWait:(reason:unknown)=>void=()=>{};
    const stopped=new Promise<never>((_,reject)=>{rejectWait=reject;}),abort=()=>rejectWait(controller.signal.reason);
    controller.signal.addEventListener('abort',abort,{once:true});
    const active=()=>{controller.signal.throwIfAborted();if(!alive||job!==controller)throw new Error('Stale audio preparation.');};
    const work=async()=>{
      if(savedProject){const snapshot=$state.snapshot(savedProject);const {authoredProjectAudioChannels,prepareProjectAudio}=await import('../../../packages/audio/src/project-preview');active();
        const channels=sceneSoundtrack?channelCount:channelCount??authoredProjectAudioChannels(snapshot);
        const prepared=await prepareProjectAudio(snapshot,async(path,signal)=>{if(folderLoader){const blob=await folderLoader(path,signal);active();return blob;}const asset=selectedFiles[path];if(!asset)throw new Error(`Select WAV for ${path}`);return asset;},{signal:controller.signal,timeoutMs:Math.max(1,deadline-Date.now()),startFrame:from,endFrame:to,channelCount:channels,sampleRate:rate,sceneAudioBaseRate:sceneSoundtrack?(rate??48000):undefined,includeMovieAudio:movieAudioClips!==undefined});active();
        const { assets, peak, clippedSamples } = prepared.resampling;
        if (assets) conversion = `Resampled ${assets} saved ${assets === 1 ? 'asset' : 'assets'} to ${prepared.sampleRate} Hz. Filter peak ${peak.toFixed(3)}. ${clippedSamples} clipped samples before mixing.`;
        return prepared;
      }

      const [{decodePcm16WavAsync},{mixTimelinePcmAsync},buffer]=await Promise.all([import('../../../packages/audio/src/wav-async'),import('../../../packages/audio/src/pcm-async'),selected!.arrayBuffer()]);active();
      const decoded=await decodePcm16WavAsync(new Uint8Array(buffer),{signal:controller.signal,timeoutMs:Math.max(1,deadline-Date.now())});active();
      let channels=decoded.channels,sampleRate=decoded.sampleRate;
      const inSamples=Math.round(fadeIn*sampleRate/1000),outSamples=Math.round(fadeOut*sampleRate/1000);
      if(!Number.isSafeInteger(inSamples)||!Number.isSafeInteger(outSamples)||inSamples>decoded.frames||outSamples>decoded.frames)throw new Error('Invalid audio clip fade lengths.');
      if(rate!==undefined&&rate!==sampleRate){
        const {resamplePcm}=await import('../../../packages/audio/src/resample');active();
        const converted=await resamplePcm(channels,sampleRate,rate,{signal:controller.signal,timeoutMs:Math.max(1,deadline-Date.now()),maxBytes:MAX_AUDIO_PCM_BYTES});active();
        channels=converted.channels;sampleRate=converted.sampleRate;conversion=`Resampled ${decoded.sampleRate} to ${sampleRate} Hz. Filter peak ${converted.peak.toFixed(3)}; ${converted.clippedSamples} clipped samples before mixing.`;
      }
      const mixed=await mixTimelinePcmAsync([{startFrame:at,gain:level,fadeInSamples:Math.round(inSamples*sampleRate/decoded.sampleRate),fadeOutSamples:Math.round(outSamples*sampleRate/decoded.sampleRate),sampleRate,channels}],
        {startFrame:from,endFrame:to,fps,sampleRate,channelCount:channelCount??channels.length as 1|2,
          convertChannels:channelCount!==undefined,maxBytes:MAX_AUDIO_PCM_BYTES,maxWorkSamples:MAX_TIMELINE_MIX_SAMPLES},
        {signal:controller.signal,timeoutMs:Math.max(1,deadline-Date.now()),maxInputBytes:MAX_AUDIO_PCM_BYTES});active();return mixed;
    };
    try{const mixed=await Promise.race([work(),stopped]);active();preparedFirst=from+1;preparedLast=to;seekFrame=preparedFirst;currentFrame=preparedFirst;result=mixed;conversionNote=conversion;void renderPresentation();status='Audio prepared. Playback starts only when you press Play.';}
    catch(e){if(alive&&job===controller){status=controller.signal.aborted?'Audio preparation cancelled.':'Preparation failed.';error=String(e);}}
    finally{clearTimeout(timer);controller.signal.removeEventListener('abort',abort);if(job===controller){job=undefined;busy=false;followAction(cancelButton,result?playButton:prepareButton);}}
  }
  const savePicker=(window as unknown as {showSaveFilePicker?:(options:{suggestedName:string;types:{description:string;accept:Record<string,string[]>}[]})=>Promise<{createWritable:()=>Promise<WritableStream<Uint8Array>>}>}).showSaveFilePicker;
  const canSaveFile = desktop || typeof savePicker === 'function';
  let committing=$state(false);
  async function download(save=false,format:'wav'|'opus'='wav'){
    const prepared=result;if(!license.canSaveNow()||!prepared||busy||exporting||(save&&!canSaveFile))return;
    const nativeSave = save && typeof savePicker !== 'function';
    const origin = nativeSave && document.activeElement instanceof HTMLButtonElement ? document.activeElement : undefined;
    if(format==='opus'&&!canEncodeOpus)return;
    const protectAgainstClipping=rejectClipping;
    if (protectAgainstClipping && prepared.clippedSamples > 0) {
      error = `${prepared.clippedSamples} channel samples would clip (peak ${prepared.peak.toFixed(3)}). Lower the gain or scene master volume and prepare again, or clear Stop export if the mix clips.`;
      status = 'Audio export stopped.';
      return;
    }
    const precision=wavPrecision,bitrate=opusBitrate;
    const floating=precision==='float32',bitDepth=floating?32:precision;
    const wavOptions={bitDepth,floating,maxBytes:MAX_AUDIO_FILE_BYTES};
    if(format==='opus'&&!opusBitratePresets.includes(bitrate)){error='Choose a supported Opus bitrate.';return;}
    const label=format==='opus'?'Opus':'WAV';
    const filename=`splash-audio.${format}`,mime=format==='opus'?'audio/ogg':'audio/wav';
    const description=format==='opus'?'Ogg Opus audio':floating?'32-bit floating-point WAV audio':`PCM${bitDepth} WAV audio`;
    const controller=new AbortController();exportJob=controller;exporting=true;exportLabel=label;error='';status=`Encoding ${label}...`;
    let destination:ReturnType<typeof import('../../../packages/export-video/src/media-destination').createMediaWritableDestination>|undefined;
    let deadline=0,timer:ReturnType<typeof setTimeout>|undefined;
    let rejectWait:(reason:unknown)=>void=()=>{};const stopped=new Promise<never>((_,reject)=>{rejectWait=reject;});void stopped.catch(()=>{});const abort=()=>rejectWait(controller.signal.reason);controller.signal.addEventListener('abort',abort,{once:true});
    const expire=()=>controller.abort(new Error('Audio export timed out.'));
    const active=()=>{if(deadline&&Date.now()>=deadline)expire();controller.signal.throwIfAborted();license.assertOutputAllowed();if(!alive||exportJob!==controller||result!==prepared)throw new Error('Stale audio export.');};
    const remaining=()=>{active();return Math.max(1,deadline-Date.now());};
    try{
      // Invoke the picker in the click gesture. Its wait time is outside encoding and writing.
      const handle=save&&!nativeSave?await Promise.race([savePicker!.call(window,{suggestedName:filename,types:[{description,accept:{[mime]:[`.${format}`]}}]}),stopped]):undefined;
      active();
      const openWritable=handle?.createWritable;
      if(save&&!nativeSave&&(!handle||typeof openWritable!=='function'))throw new Error('Invalid audio save destination.');
      deadline=Date.now()+10000;timer=setTimeout(expire,10000);
      const work=async()=>{
        if(format==='opus'){
          const {encodeOggOpus}=await import('../../../packages/export-video/src/ogg-opus');
          let channels=prepared.channels;
          if(prepared.sampleRate!==48000){
            const {resamplePcm}=await import('../../../packages/audio/src/resample');
            active();
            const range=audioSampleRange(preparedFirst-1,preparedLast,fps,48000);
            status='Converting the prepared mix to 48 kHz...';
            const converted=await resamplePcm(channels,prepared.sampleRate,48000,{signal:controller.signal,
              timeoutMs:remaining(),waitForRenderer:true,outputFrames:range.end-range.start});
            active();
            if(protectAgainstClipping&&converted.clippedSamples>0){
              throw new Error(`48 kHz conversion would clip ${converted.clippedSamples} channel samples (peak ${converted.peak.toFixed(3)}). Lower the gain or scene master volume and prepare again.`);
            }
            channels=converted.channels;status='Encoding Opus...';
          }
          return encodeOggOpus(channels,{signal:controller.signal,timeoutMs:remaining(),maxBytes:64*1024*1024,bitrate});
        }
        const {encodePcmWavAsync}=await import('../../../packages/audio/src/wav-encode-async');
        return encodePcmWavAsync(prepared.channels,prepared.sampleRate,{signal:controller.signal,timeoutMs:remaining(),...wavOptions});
      };
      // WAV can stream directly. Opus must complete successfully before opening a writer.
      const bytes=!handle||format==='opus'?await Promise.race([work(),stopped]):undefined;
      active();
      const detail=format==='opus'?`48 kHz at a target of ${bitrate/1000} kbps.`:floating?'32-bit floating-point samples.':`PCM${bitDepth} quantization; no dithering.`;
      if(nativeSave){
        if(!bytes)throw new Error('Audio encoding did not produce a file.');
        clearTimeout(timer);
        committing=true;
        status=`Choose where to save the ${label} file…`;
        const chosen=await saveNativeAudioFile(format,bytes);
        if(alive&&exportJob===controller)status=chosen?`${label} file saved. ${detail}`:'Audio export cancelled.';
        return;
      }
      if(handle){
        const {createMediaWritableDestination}=await Promise.race([import('../../../packages/export-video/src/media-destination'),stopped]);
        const opening=Promise.resolve().then(()=>{active();return openWritable!.call(handle);}).then(async stream=>{
          let sink:ReturnType<typeof createMediaWritableDestination>;
          try{sink=createMediaWritableDestination(stream,format==='wav'?MAX_AUDIO_FILE_BYTES:64*1024*1024);}
          catch(cause){
            try{await stream.abort(cause);}
            catch(cleanup){throw new AggregateError([cause,cleanup],'Audio destination admission and cleanup failed.');}
            throw cause;
          }
          try{active();destination=sink;return sink;}
          catch(cause){
            try{await sink.abort(cause);}
            catch(cleanup){throw new AggregateError([cause,cleanup],'Audio destination admission and cleanup failed.');}
            throw cause;
          }
        });
        const sink=await Promise.race([opening,stopped]);active();
        let receipt:{bytesWritten:number};
        if(bytes){
          status='Writing Opus file...';
          await sink.write(bytes,controller.signal);
          receipt={bytesWritten:bytes.length};
        }else{
          const {streamPcmWav}=await Promise.race([import('../../../packages/audio/src/wav-chunk-async'),stopped]);
          status='Streaming WAV file...';
          receipt=await streamPcmWav(prepared.channels,prepared.sampleRate,async(chunk,signal)=>{
            active();await sink.write(chunk,signal);active();
          },{signal:controller.signal,timeoutMs:remaining(),...wavOptions});
        }
        active();clearTimeout(timer);committing=true;status=`Finishing ${label} file...`;
        await sink.commit(receipt,controller.signal);destination=undefined;
        if(alive&&exportJob===controller)status=`${label} file saved. ${detail}`;
        return;
      }
      if(!bytes)throw new Error('Audio encoding did not produce a file.');
      const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:mime}));
      try{const link=document.createElement('a');link.href=url;link.download=filename;link.click();status=`${label} download started. ${detail}`;}
      finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
    }catch(e){if(alive&&exportJob===controller){error=String(e);status=save?'Audio export did not save.':'Audio export did not download.';}}
    finally{clearTimeout(timer);controller.signal.removeEventListener('abort',abort);try{await destination?.abort(new Error('Audio export did not commit.'));}catch(cleanup){if(alive&&exportJob===controller)error=`Audio destination cleanup failed: ${String(cleanup)}`;}if(exportJob===controller){
      exportJob=undefined;exporting=false;committing=false;
      if(origin)void tick().then(()=>{
        const focused=document.activeElement;
        if(alive&&origin.isConnected&&!origin.disabled&&(focused===document.body||focused===origin.closest('dialog')))
          origin.focus({preventScroll:true});
      });
    }}
  }
  function monitor(){
    if(!alive||!playback||!playing)return;
    try{const position=playback.position();currentFrame=position.frame+1;publishFrame();if(position.ended){stop();status='Playback ended.';return;}animation=requestAnimationFrame(monitor);}
    catch(e){stop();error=String(e);status='Playback failed.';}
  }
  function pause(){
    try{if(!playback)return;const position=playback.pause();version++;playing=false;currentFrame=position.frame+1;publishFrame();if(animation!==undefined)cancelAnimationFrame(animation);animation=undefined;status='Audio paused. Play resumes this position.';followAction(pauseButton,playButton);}
    catch(e){stop();error=String(e);}
  }
  function seek(){
    try{if(!result||!Number.isSafeInteger(seekFrame)||seekFrame<preparedFirst||seekFrame>preparedLast)throw new Error('Choose a frame inside the prepared range.');
      stopAudition();if(playback)playback.seek(seekFrame-1);version++;playing=false;currentFrame=seekFrame;publishFrame();if(animation!==undefined)cancelAnimationFrame(animation);animation=undefined;error='';status='Audio seeked and paused.';
    }catch(e){error=String(e);}
  }
  async function play(){
    const prepared=result;if(!prepared||busy||playing)return;error='';const token=++version;
    stopAudition();
    try{
      if(!playback){const audio=new AudioContext({sampleRate:prepared.sampleRate});context=audio;playback=createAudioPlayback(audio,prepared.channels,{startFrame:preparedFirst-1,endFrame:preparedLast,fps,sampleRate:prepared.sampleRate,loop:previewLoop,...(listenAtExportPrecision&&wavPrecision!=='float32'?{bitDepth:wavPrecision}:{})});playback.seek(currentFrame-1);hasPlayback=true;}
      playback.setVolume(previewMuted?0:previewVolume/100);
      const activePlayback=playback;playing=true;status='Starting audio...';followAction(playButton,pauseButton);const position=await activePlayback.play();
      if(!alive||version!==token||playback!==activePlayback||!position)return;
      currentFrame=position.frame+1;publishFrame();status='Playing audio.';monitor();
    }catch(e){if(alive&&version===token){stop();error=String(e);status='Playback failed.';}}
  }
  onDestroy(()=>{alive=false;invalidate();});
</script>
{#if draft}<h2>Preview unapplied audio</h2>{/if}
{#if draft}<p>Listen to your draft placement, volume, source in points and fades before applying them. Prepare audio, then press Play. Returning to edits stops playback and keeps your draft; the document changes only when you apply it.</p>{/if}
<fieldset disabled={committing} class="preview-controls">
<label>Audio output channels <select bind:value={outputChannels} onchange={()=>{invalidate();status='Prepare the changed output channels.';}}><option value="source">{savedProject?'Authored channels and balance':'Source channels'}</option><option value="mono">Mono (average stereo)</option><option value="stereo">Stereo (duplicate mono)</option></select></label>
{#if savedProject}
{#if clipPreview}<p>Preview this clip on its own with its saved effects and scene master volume. Prepare audio, then press Play.{clipPreview.muted?' This clip is muted.':''}</p>
{:else if sourceName}<p>Preview this library asset at its original volume, without placing it on the timeline. Prepare audio, then press Play. Closing stops playback. The range ends at the next whole frame after the source ends.</p>
{:else if sceneSoundtrack}<p>Preview the {draft?'draft':'scene'} soundtrack over {duration} frames at {fps} fps. The mix includes graphic symbols{movieAudioClips?.length ? ' and sounds from exposed Movie Clip timelines' : ''}. Provide the WAVs used in the chosen frame range or use the saved project files.</p>
{:else}<p>Preview {savedProject.audioClips?.length} {draft?'draft':'saved'} clips over {duration} frames at {fps} fps. Provide the WAVs used in the chosen frame range. Timing, sample offsets and gains come from the {draft?'draft':'project'}; metadata must match. Preparation is silent and playback is independent of the stage. File selections are temporary.</p>{/if}
<p>Automatic keeps a common source rate. Mixed rates use 48000 Hz unless closely spaced trims or envelope points need a higher rate. This choice applies to preview and WAV export.</p>
{#if loadSaved}<label><input type="checkbox" bind:checked={useFolder} onchange={()=>{invalidate();status='Prepare audio to load the chosen source.';}}/>Use project folder WAV files</label>{/if}
{#if !useFolder}{#each referenced as asset (asset.id)}<label>WAV for {asset.path}<input type="file" accept=".wav,audio/wav" onchange={(event)=>selectAsset(asset.path,event)}/></label>{/each}{/if}
{:else}
<p>Temporary WAV preview over {duration} frames at {fps} fps. Audio is not saved in the project. Output channels apply to playback and audio exports: mono averages stereo, and stereo duplicates mono. The original file is unchanged. Prepare is silent; playback is independent of the stage.</p>
<label>PCM16 WAV file <input type="file" accept=".wav,audio/wav" onchange={select}/></label>
<label>Audio start frame <input type="number" min="1" max={duration} step="1" disabled={busy} bind:value={start} onchange={()=>{invalidate();status='Prepare the changed settings.';}}/></label>
<label>Audio gain <input type="number" min="0" max="4" step="0.1" disabled={busy} bind:value={gain} onchange={()=>{invalidate();status='Prepare the changed settings.';}}/></label>
<label>Audio fade in (ms) <input type="number" min="0" step="1" bind:value={fadeInMs} onchange={()=>{invalidate();status='Prepare the changed fades.';}}/></label>
<label>Audio fade out (ms) <input type="number" min="0" step="1" bind:value={fadeOutMs} onchange={()=>{invalidate();status='Prepare the changed fades.';}}/></label>
<p>Linear fades use the source WAV endpoints, rounded to the nearest sample. Zero disables a fade; overlapping fades multiply. Each fade must fit the source duration.</p>
{/if}
<label>Audio output sample rate <select bind:value={targetRate} onchange={()=>{invalidate();status='Prepare the changed sample rate.';}}><option value="source">{savedProject?`Automatic (${automaticSavedRate} Hz)`:'Keep source rate'}</option>{#each audioExportSampleRates as rate}<option value={String(rate)}>{rate} Hz</option>{/each}</select></label>
<p>Optional browser resampling affects preview and WAV download. At 11025 Hz, PCM16 WAV uses one quarter of the sample storage of 44100 Hz; 22050 Hz uses half. Duration and channel count stay the same. Frequencies above half the selected sample rate cannot be retained (5512.5 Hz at 11025 Hz output). Cancel discards results; native rendering may finish in the background before another conversion can start.</p>
<fieldset><legend>Audio range (inclusive document frames)</legend>
<label>Audio range first frame <input type="number" min="1" max={duration} step="1" bind:value={rangeFirst} onchange={()=>{invalidate();status='Prepare the changed range.';}}/></label>
<label>Audio range last frame <input type="number" min="1" max={duration} step="1" bind:value={rangeLast} onchange={()=>{invalidate();status='Prepare the changed range.';}}/></label>
</fieldset>
{#if followFrame}<label><input type="checkbox" bind:checked={followRoot} onchange={()=>{if(!followRoot)releaseFrame?.();else if(result){try{publishFrame();}catch(e){stop();error=String(e);}}}}/>Follow audio on root timeline</label><p>Opt-in root frame preview only. Stop, source changes or closing restores the prior stage frame. Nested movie clocks are not synchronized to audio.</p>{/if}
{#if presentationProject}
<label><input type="checkbox" bind:checked={showPresentation} onchange={()=>{clearPresentation();if(showPresentation)void renderPresentation();}}/>Show animation with audio</label>
{#if showPresentation}<p>Detached animation follows the audio frame, including nested movies. Buttons stay Up and scripts do not run. Rendering may lag playback.</p><canvas bind:this={presentationCanvas} aria-label="Audio animation preview" width="1" height="1"></canvas><p aria-label="Audio animation frame">{presentationFrame===null?'No animation frame displayed.':`Animation frame ${presentationFrame}`}</p>{/if}
{/if}
<label>WAV export precision <select aria-label="WAV export precision" bind:value={wavPrecision} disabled={exporting} onchange={()=>{if(listenAtExportPrecision){stop();status='Export precision changed. Press Play to audition it.';}}}><option value={8}>8-bit PCM (smaller, lower quality)</option><option value={16}>16-bit PCM</option><option value={24}>24-bit PCM</option><option value={32}>32-bit PCM (integer)</option><option value="float32">32-bit floating-point</option></select></label>
<p>8-bit WAV uses half the sample storage of 16-bit but introduces more quantization noise. 24-bit WAV retains more precision from mixing and effects and uses 50% more sample storage than 16-bit. It cannot restore detail lost during import. All options round without dither; this choice affects WAV download and file save. Enable precision audition below to hear the quantization before export.</p>
<label><input type="checkbox" bind:checked={listenAtExportPrecision} onchange={()=>{stop();status='Listening precision changed. Press Play to listen.';}}/>Listen at WAV export precision</label>
<p>When enabled, playback and frame audition use the selected PCM precision. Preview volume and mute still apply. Turning this option on or off, or changing precision while enabled, stops listening. Prepared audio, original files and exported bytes are unchanged by this listening option.</p>
{#if opusEncodingAvailable}
  <label>Opus target bitrate <select aria-label="Opus target bitrate" bind:value={opusBitrate} disabled={busy||exporting}>
    {#each opusBitratePresets as bitrate}<option value={bitrate}>{bitrate/1000} kbps</option>{/each}
  </select></label>
{/if}
<label><input type="checkbox" bind:checked={rejectClipping} disabled={busy||exporting} /> Stop export if the mix clips</label>
<div class="actions">
  <button bind:this={prepareButton} disabled={!ready||busy} onclick={prepare}>Prepare audio</button>
  <button bind:this={cancelButton} disabled={!busy} onclick={cancel}>Cancel audio preparation</button>
  <button disabled={!license.savingAllowed||!result||busy||exporting} onclick={()=>download()}>Download prepared WAV</button>
  <button disabled={!license.savingAllowed||!result||busy||exporting||!canSaveFile} onclick={()=>download(true)}>Save prepared WAV to file...</button>
  {#if opusEncodingAvailable||exportOpus}
    <button disabled={!license.savingAllowed||!canEncodeOpus||busy||exporting} onclick={()=>download(false,'opus')}>Download prepared Opus</button>
    <button disabled={!license.savingAllowed||!canEncodeOpus||busy||exporting||!canSaveFile} onclick={()=>download(true,'opus')}>Save prepared Opus to file...</button>
  {/if}
  {#if exporting&&!committing}<button onclick={()=>exportJob?.abort(new Error('Audio export cancelled.'))}>Cancel {exportLabel} export</button>{/if}
  <button bind:this={playButton} disabled={!result||busy||playing} onclick={play}>Play audio</button>
  <button bind:this={pauseButton} disabled={!playing} onclick={pause}>Pause audio</button>
  <button bind:this={stopButton} disabled={!hasPlayback&&!presentationActive&&!auditioning} onclick={()=>{stop();status='Audio stopped.';}}>Stop audio</button>
</div>
{#if exportOpus&&!opusEncodingAvailable}<p>Opus export requires a browser with WebCodecs audio encoding.</p>
{:else if opusEncodingAvailable&&result&&result.sampleRate!==48000}<p>Export creates 48 kHz Opus from the prepared mix at {result.sampleRate.toLocaleString('en-US')} Hz.</p>{/if}
<label>Preview volume <input type="range" min="0" max="100" step="1" value={previewVolume} aria-valuetext={`${previewVolume} percent`} oninput={event=>{previewVolume=event.currentTarget.valueAsNumber;updatePreviewVolume();}}/> {previewVolume}%</label>
<label><input type="checkbox" checked={previewMuted} onchange={event=>{previewMuted=event.currentTarget.checked;updatePreviewVolume();}}/>Mute preview</label>
<label><input type="checkbox" checked={previewLoop} onchange={event=>{previewLoop=event.currentTarget.checked;stop();status='Loop setting changed. Press Play to listen from the start of the prepared range.';}}/>Loop prepared range</label>
<p>Loop repeats the prepared frame range while listening, including any silence. Changing it stops playback. Saved clips and exports do not repeat.</p>
<p>Preview volume and mute affect listening only. Saved clip levels and WAV exports keep their prepared volume.</p>
<label><input type="checkbox" bind:checked={audibleSeek} onchange={()=>{stopAudition();status=audibleSeek?'Audible seeking enabled. Move the position slider to audition frames.':'Audible seeking disabled.';}}/>Audition while seeking</label>
<p>When enabled, moving the position slider by mouse or keyboard pauses normal playback and auditions the new frame once. Moving again replaces the previous audition. Preview volume and mute apply. Turn it off for silent seeking; the document and WAV export are unchanged.</p>
<label>Audio position (seek and pause) <input type="range" min={preparedFirst} max={preparedLast} step="1" disabled={!result||busy} value={currentFrame} aria-valuetext={`Frame ${currentFrame}, ${((currentFrame-1)/fps).toFixed(3)} seconds`} oninput={event=>{seekFrame=event.currentTarget.valueAsNumber;seek();if(audibleSeek)void auditionFrame();}}/></label>
<label>Audio seek frame <input type="number" min={preparedFirst} max={preparedLast} step="1" disabled={!result||busy} bind:value={seekFrame}/></label>
<button disabled={!result||busy} onclick={seek}>Seek audio and pause</button>
<button disabled={!result||busy||playing} onclick={auditionFrame}>Audition current frame</button>
<p>Audition plays only the current frame once, using preview volume and mute. Seek to inspect another frame. It leaves the playhead and prepared WAV unchanged, even when Loop prepared range is enabled.</p>
{#if result}<p aria-label="Audio playback position">Audio frame {currentFrame} of {duration}</p>{/if}
<p role="status">{status}</p>
{#if conversionNote}<p>{conversionNote}</p>{/if}
{#if error}<p role="alert">{error}</p>{/if}
{#if result}<p>{result.channels.length} channels · {result.sampleRate} Hz · {result.channels[0].length} samples · Peak {result.peak.toFixed(3)} · {result.clippedSamples} clipped samples</p>{/if}
{#if reduceClipping&&result&&result.peak>1&&preparedFirst===1&&preparedLast===duration&&outputChannels==='source'}
<button disabled={busy||exporting} onclick={()=>{const peak=result?.peak;if(peak!==undefined){stop();reduceClipping?.(peak);}}}>Reduce draft clipping</button>
<p>Lower scene master volume to target a 99% peak at this output rate. Returns to the draft for review and Apply; clip levels and source files are preserved. This action requires the full scene and source channels. It cannot repair distortion already in a source file.</p>
{/if}
</fieldset>
<style>
  .preview-controls{border:0;padding:0;margin:0;min-width:0}
  canvas{max-width:100%;max-height:300px;object-fit:contain}label{display:block;margin:12px 0}input{margin-left:8px}.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}p{max-width:560px}
</style>
