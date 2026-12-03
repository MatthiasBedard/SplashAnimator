import {validateProject,type AudioAsset,type AudioClip,type Project} from '../../../packages/document/src';
import {isAudioKeyframe} from '../../../packages/animation/src/audio-frame-anchors';
import {audioSampleRange} from '../../../packages/audio/src/pcm';
import {audioClipStopFrame,audioLayerExposureEnd,automaticProjectAudioSampleRate,boundStreamAudioClip,skippedTimelineAudioStarts,timelineClipSamples} from '../../../packages/audio/src/clip-timing';
import {graphicClipSamples,planSceneGraphicAudio,sceneSoundtrackClips,type SymbolAudioCue} from '../../../packages/audio/src/graphic-symbol-audio';
import {planMovieSoundtrack,type MovieAudioCue} from '../../../packages/audio/src/movie-soundtrack';
export {audioClipStopFrame,boundStreamAudioClip,skippedTimelineAudioStarts,timelineClipSamples as waveformClipSamples};

/** The waveform on the artwork row describes the key's exposure. The scene mix uses real playback timing. */
export function boundLayerWaveformClip(clip: AudioClip, project: Pick<Project, 'layers' | 'duration'>): AudioClip {
  const layer = project.layers.find(layer => layer.id === clip.layerId);
  if (!layer || !isAudioKeyframe(layer, clip.startFrame)) return boundStreamAudioClip(clip, project);
  const frames = audioLayerExposureEnd(layer, project.duration, clip.startFrame) - clip.startFrame;
  return { ...clip, playbackFrames: Math.min(frames, clip.playbackFrames ?? frames) };
}

export function timelineWaveformSampleRate(project: Project, includeGraphicAudio = false, movieCues: SymbolAudioCue[] = []) {
  const clips = includeGraphicAudio ? sceneSoundtrackClips(project) : project.audioClips ?? [];
  return automaticProjectAudioSampleRate({ assets: project.assets, audioClips: [...clips, ...movieCues.map(cue => cue.clip)] }, 48000);
}

export type MovieWaveformPlan = { cues: MovieAudioCue[]; error: string };
export function waveformMovieCues(project: Project, include: boolean): MovieWaveformPlan {
  try {
    return { cues: include ? planMovieSoundtrack(project) : [], error: '' };
  } catch (cause) { return { cues: [], error: String(cause) }; }
}

export function waveformGraphicCues(project: Project, include: boolean, first: number, end: number, sampleRate: number, layerIds?: ReadonlySet<string>) {
  try {
    const cues = include && end > first && !project.audioClips?.some(clip => clip.solo)
      ? planSceneGraphicAudio(project, undefined, { first, end, sampleRate, layerIds }) : [];
    return { cues, error: '' };
  } catch (cause) { return { cues: [], error: String(cause) }; }
}

type WaveformViewport = { frameStart: number; width: number; cellWidth: number; fps: number; duration: number; sampleRate: number };

export function graphicWaveformSpan(cue: SymbolAudioCue, audio: AudioAsset, viewport: WaveformViewport, bottom: number, masterGain?: number) {
  const { fps, sampleRate, frameStart, cellWidth, width } = viewport;
  const timing = graphicClipSamples(cue, audio, fps, sampleRate);
  const position = (sample: number) => Number(((sample / sampleRate * fps - frameStart) * cellWidth).toFixed(3));
  const left = Math.max(0, position(timing.start)), right = Math.min(width, position(timing.end));
  if (right <= left) return [];
  const silence = waveformSilenceReason(cue.clip, masterGain, false, false);
  return [{name:`${audio.name} (${cue.symbolName})${silence?` [${silence}]`:''}`,silence,
    path:`M${left},2H${right}V${bottom}H${left}Z`,timing}];
}

export function waveformSilenceReason(clip: AudioClip, masterGain: number | undefined, soloing: boolean, skipped: boolean) {
  if (clip.muted) return 'muted';
  if (soloing && !clip.solo) return 'excluded by Solo';
  if (skipped) return 'sound already playing';
  if (masterGain === 0) return 'scene volume 0';
  if (clip.gain === 0) return 'clip volume 0';
  return '';
}

export function waveformStopMarkers(clips: readonly AudioClip[], frameStart: number, cellWidth: number,
  width: number, duration: number) {
  const frames = new Set<number>();
  for (const clip of clips) {
    const at = audioClipStopFrame(clip);
    if (at !== undefined && at >= frameStart && at < duration && (at - frameStart) * cellWidth < width)
      frames.add(at);
  }
  return Array.from(frames).sort((a, b) => a - b).map(at => ({ frame: at + 1, x: (at - frameStart) * cellWidth }));
}

/** Draw one tick per visible restart. Suppress subpixel-dense copies and merge nearby marks from overlapping clips. */
export function waveformRepeatMarks(spans: readonly { start: number; end: number; passSamples: number; phaseStart?: number }[],
  { frameStart, width, cellWidth, fps, duration, sampleRate }: WaveformViewport) {
  const pixelsPerSample = fps * cellWidth / sampleRate;
  const left = frameStart * cellWidth;
  const right = Math.min(width, 8192);
  const sceneEnd = Math.round(duration * sampleRate / fps);
  const marks = new Map<number, number>();
  for (const { start, end, passSamples, phaseStart = start } of spans) {
    // Closely spaced cycles are better read at a closer zoom.
    if (passSamples * pixelsPerSample < 6) continue;
    const first = Math.max(1, Math.ceil((Math.max(start, left / pixelsPerSample) - phaseStart) / passSamples));
    const limit = Math.min(end, sceneEnd);
    for (let sample = phaseStart + passSamples * first; sample < limit; sample += passSamples) {
      const x = sample * pixelsPerSample - left;
      if (x >= right) break;
      if (x <= 0) continue;
      const bucket = Math.floor(x / 4);
      if (!marks.has(bucket)) marks.set(bucket, x);
    }
  }
  return Array.from(marks.values()).sort((a, b) => a - b).map(x => `M${Number(x.toFixed(2))},0v1`).join('');
}

/** Waveform-only viewport selection. Validate the entire original document before filtering;
 * use the same rounded resampling/offset boundaries as project audio preparation.
 * Exports and playback must still prepare their complete requested project range.
 */
export function waveformProjectRange(project:Project,first:number,last:number,sampleRate:number,boundClip=boundStreamAudioClip):Project{
  const snapshot=validateProject(project),range=audioSampleRange(first,last,snapshot.fps,sampleRate);
  if(last>snapshot.duration)throw Error('Waveform range exceeds project duration.');
  const assets=new Map(snapshot.assets.map(asset=>[asset.id,asset.audio]));
  const skipped = skippedTimelineAudioStarts(snapshot);
  // Resolve scene-wide solo before viewport/layer filtering. An offscreen or
  // other-layer solo must still silence nonsolo clips in this detached view.
  const soloing = snapshot.audioClips?.some(clip => clip.solo === true);
  snapshot.audioClips = (snapshot.audioClips ?? []).map(clip => boundClip(clip, snapshot));
  for (const clip of snapshot.audioClips) {
    if (skipped.has(clip.id) || soloing && !clip.solo) clip.muted = true;
    delete clip.startMode;
  }
  snapshot.audioClips=(snapshot.audioClips??[]).filter(clip=>{
    const audio=assets.get(clip.assetId)!;
    const {start,end}=timelineClipSamples(clip,audio,snapshot,sampleRate);
    return end>start&&start<range.end&&end>range.start;
  });
  // The detached mix may add an exposure limit to a clip saved before limits were introduced.
  if (snapshot.schemaVersion < 73 && snapshot.audioClips.some(clip => clip.playbackFrames !== undefined))
    snapshot.schemaVersion = 73;
  return snapshot;
}

/** Reduce a validated timeline mix to signed pixel envelopes using absolute sample boundaries.
 * Yield during long scans so viewport changes can cancel without retaining a stale result.
 */
export async function audioWaveformPaths(channels:readonly Float32Array[],sampleRate:number,fps:number,
  first:number,cellWidth:number,width:number,signal:AbortSignal,separate=false){
  if(!channels.length||channels.length>2||!channels[0].length||channels.some(c=>c.length!==channels[0].length)||
    channels[0].length*channels.length>33554432||!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000||
    !Number.isFinite(fps)||fps<=0||!Number.isSafeInteger(first)||first<0||!Number.isFinite(cellWidth)||cellWidth<1||
    !Number.isInteger(width)||width<1||width>8192)throw Error('Invalid waveform range.');
  const base=Math.round(first*sampleRate/fps);
  const combined:string[]=[],left:string[]=[],right:string[]=[];
  const [leftChannel,rightChannel]=channels;
  function append(parts:string[],x:number,low:number,high:number){
    if(low!==0||high!==0)parts.push(`M${x+.5},${(23-high*20).toFixed(2)}V${(23-low*20).toFixed(2)}`);
  }
  let work=0;
  signal.throwIfAborted();
  for(let x=0;x<width;x++){
    const from=Math.max(0,Math.round((first+x/cellWidth)*sampleRate/fps)-base);
    const to=Math.min(channels[0].length,Math.round((first+(x+1)/cellWidth)*sampleRate/fps)-base);
    let leftLow=0,leftHigh=0,rightLow=0,rightHigh=0;
    for(let i=from;i<to;i++){
      const l=leftChannel[i];
      if(!Number.isFinite(l)||Math.abs(l)>1)throw Error('Invalid waveform sample.');
      leftLow=Math.min(leftLow,l);leftHigh=Math.max(leftHigh,l);
      if(rightChannel){
        const r=rightChannel[i];
        if(!Number.isFinite(r)||Math.abs(r)>1)throw Error('Invalid waveform sample.');
        rightLow=Math.min(rightLow,r);rightHigh=Math.max(rightHigh,r);
      }
      if(++work%65536===0){await new Promise<void>(resolve=>setTimeout(resolve,0));signal.throwIfAborted();}
    }
    append(combined,x,Math.min(leftLow,rightLow),Math.max(leftHigh,rightHigh));
    if(separate&&rightChannel){
      append(left,x,leftLow,leftHigh);
      append(right,x,rightLow,rightHigh);
    }
  }
  signal.throwIfAborted();
  return {combined:combined.join(''),left:left.join(''),right:right.join('')};
}

export async function audioWaveformPath(channels:readonly Float32Array[],sampleRate:number,fps:number,
  first:number,cellWidth:number,width:number,signal:AbortSignal):Promise<string>{
  return (await audioWaveformPaths(channels,sampleRate,fps,first,cellWidth,width,signal)).combined;
}
