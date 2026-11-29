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
