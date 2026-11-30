import {validateProject,type AudioClip,type Project} from '../../../packages/document/src';
import {audioSampleRange} from '../../../packages/audio/src/pcm';

export function audioClipStopFrame(clip: AudioClip) {
  return clip.playbackFrames === undefined ? undefined : clip.startFrame + clip.playbackFrames;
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

export function waveformClipSamples(clip: AudioClip, audio: { frames: number; sampleRate: number },
  { fps, duration }: Pick<Project, 'fps' | 'duration'>, sampleRate: number) {
  const start = Math.round(clip.startFrame * sampleRate / fps);
  const passSamples = Math.round((clip.endSamples ?? audio.frames) * sampleRate / audio.sampleRate) -
    Math.round(clip.offsetSamples * sampleRate / audio.sampleRate);
  let end = clip.loopToEnd ? Math.round(duration * sampleRate / fps) : start + passSamples * (clip.repeatCount ?? 1);
  const stopFrame = audioClipStopFrame(clip);
  if (stopFrame !== undefined) end = Math.min(end, Math.round(stopFrame * sampleRate / fps));
  return { start, end, passSamples };
}

/** Draw one tick per visible restart. Suppress subpixel-dense copies and merge nearby marks from overlapping clips. */
export function waveformRepeatMarks(spans: readonly { start: number; end: number; passSamples: number }[],
  { frameStart, width, cellWidth, fps, duration, sampleRate }: {
    frameStart: number; width: number; cellWidth: number; fps: number; duration: number; sampleRate: number;
  }) {
  const pixelsPerSample = fps * cellWidth / sampleRate;
  const left = frameStart * cellWidth;
  const right = Math.min(width, 8192);
  const sceneEnd = Math.round(duration * sampleRate / fps);
  const marks = new Map<number, number>();
  for (const { start, end, passSamples } of spans) {
    // Closely spaced cycles are better read at a closer zoom.
    if (passSamples * pixelsPerSample < 6) continue;
    const first = Math.max(1, Math.ceil((left / pixelsPerSample - start) / passSamples));
    const limit = Math.min(end, sceneEnd);
    for (let sample = start + passSamples * first; sample < limit; sample += passSamples) {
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
export function waveformProjectRange(project:Project,first:number,last:number,sampleRate:number):Project{
  const snapshot=validateProject(project),range=audioSampleRange(first,last,snapshot.fps,sampleRate);
  if(last>snapshot.duration)throw Error('Waveform range exceeds project duration.');
  const assets=new Map(snapshot.assets.map(asset=>[asset.id,asset.audio]));
  // Resolve scene-wide solo before viewport/layer filtering. An offscreen or
  // other-layer solo must still silence nonsolo clips in this detached view.
  if(snapshot.audioClips?.some(clip=>clip.solo===true))for(const clip of snapshot.audioClips)if(!clip.solo)clip.muted=true;
  snapshot.audioClips=(snapshot.audioClips??[]).filter(clip=>{
    const audio=assets.get(clip.assetId)!;
    const {start,end}=waveformClipSamples(clip,audio,snapshot,sampleRate);
    return end>start&&start<range.end&&end>range.start;
  });
  return snapshot;
}

/** Reduce a validated timeline mix to signed pixel envelopes using absolute sample boundaries.
 * Yield during long scans so viewport changes can cancel without retaining a stale result.
 */
export async function audioWaveformPath(channels:readonly Float32Array[],sampleRate:number,fps:number,
  first:number,cellWidth:number,width:number,signal:AbortSignal):Promise<string>{
  if(!channels.length||channels.length>2||!channels[0].length||channels.some(c=>c.length!==channels[0].length)||
    channels[0].length*channels.length>33554432||!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000||
    !Number.isFinite(fps)||fps<=0||!Number.isSafeInteger(first)||first<0||!Number.isFinite(cellWidth)||cellWidth<1||
    !Number.isInteger(width)||width<1||width>8192)throw Error('Invalid waveform range.');
  const base=Math.round(first*sampleRate/fps),parts:string[]=[];
  let work=0;
  signal.throwIfAborted();
  for(let x=0;x<width;x++){
    const from=Math.max(0,Math.round((first+x/cellWidth)*sampleRate/fps)-base);
    const to=Math.min(channels[0].length,Math.round((first+(x+1)/cellWidth)*sampleRate/fps)-base);
    let low=0,high=0;
    for(let i=from;i<to;i++){
      for(const channel of channels){
        const value=channel[i];
        if(!Number.isFinite(value)||Math.abs(value)>1)throw Error('Invalid waveform sample.');
        low=Math.min(low,value);high=Math.max(high,value);
      }
      if(++work%65536===0){await new Promise<void>(resolve=>setTimeout(resolve,0));signal.throwIfAborted();}
    }
    if(low!==0||high!==0)parts.push(`M${x+.5},${(23-high*20).toFixed(2)}V${(23-low*20).toFixed(2)}`);
  }
  signal.throwIfAborted();
  return parts.join('');
}
