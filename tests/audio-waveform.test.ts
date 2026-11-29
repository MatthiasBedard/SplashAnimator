import {describe,it,expect} from 'vitest';
import {audioWaveformPath} from '../apps/editor/src/audio-waveform';
import {mixTimelinePcm} from '../packages/audio/src/pcm';
const signal=()=>new AbortController().signal;
describe('timeline waveform envelopes',()=>{
  it('keeps silence empty and preserves signed peaks from both stereo channels',async()=>{
    expect(await audioWaveformPath([new Float32Array(80)],8000,100,0,2,2,signal())).toBe('');
    const left=new Float32Array(80),right=new Float32Array(80);
    left[1]=.5;right[20]=-1;right[50]=1;
    expect(await audioWaveformPath([left,right],8000,100,0,2,2,signal())).toBe('M0.5,13.00V43.00M1.5,3.00V23.00');
  });
  it('uses absolute sample boundaries when the viewport starts at a fractional-rate frame',async()=>{
    const rate=8000,fps=29.97,first=7,base=Math.round(first*rate/fps);
    const samples=new Float32Array(Math.round((first+2)*rate/fps)-base);
    samples[Math.round((first+.5)*rate/fps)-base]=1;
    expect(await audioWaveformPath([samples],rate,fps,first,2,4,signal())).toBe('M1.5,3.00V23.00');
  });
  it('shows the actual mixed offset and gain at the timeline frame',async()=>{
    const samples=new Float32Array(160);samples.fill(1,80);
    const mixed=mixTimelinePcm([{startFrame:2,offsetSamples:80,gain:.5,channels:[samples],sampleRate:8000}],
      {startFrame:0,endFrame:4,fps:100,sampleRate:8000,channelCount:1});
    expect(await audioWaveformPath(mixed.channels,8000,100,0,2,8,signal())).toBe('M4.5,13.00V23.00M5.5,13.00V23.00');
  });
  it('cancels during a long scan',async()=>{
    const controller=new AbortController();
    const work=audioWaveformPath([new Float32Array(100000)],8000,1,0,8,100,controller.signal);
    controller.abort();await expect(work).rejects.toThrow();
  });
  it('preserves the mixed fade envelope',async()=>{
    const mixed=mixTimelinePcm([{startFrame:0,fadeInSamples:80,channels:[new Float32Array(80).fill(1)],sampleRate:8000}],
      {startFrame:0,endFrame:1,fps:100,sampleRate:8000,channelCount:1});
    expect(await audioWaveformPath(mixed.channels,8000,100,0,2,2,signal())).toBe('M0.5,13.13V23.00M1.5,3.00V23.00');
  });
  it('rejects invalid dimensions and sample values',async()=>{
    await expect(audioWaveformPath([new Float32Array([NaN])],8000,100,0,2,2,signal())).rejects.toThrow('sample');
    await expect(audioWaveformPath([new Float32Array(80)],8000,100,0,2,9000,signal())).rejects.toThrow('range');
  });
});
